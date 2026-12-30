#include "service_wifi.h"
#include <stdio.h>
#include <string.h>
#include "nvs.h"
#include "esp_random.h"
#include "bootloader_random.h"
#include "esp_mac.h"
#include "esp_wifi.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_http_server.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"

static char ssid[32],pass[25],snapshot[384];
static bool provisioned,initialized;
static QueueHandle_t commands;
static SemaphoreHandle_t snapshot_lock;
static httpd_handle_t http;
extern const unsigned char ui_start[] asm("_binary_service_wifi_html_start");
extern const unsigned char ui_end[] asm("_binary_service_wifi_html_end");

bool service_wifi_prepare(void) {
    uint8_t mac[6];
    if(esp_read_mac(mac,ESP_MAC_WIFI_SOFTAP)!=ESP_OK) return false;
    snprintf(ssid,sizeof ssid,"MQDR-Plane-%02X%02X%02X",mac[3],mac[4],mac[5]);
    nvs_handle_t n;
    if(nvs_open("mqdrwifi",NVS_READWRITE,&n)!=ESP_OK) return false;
    size_t size=sizeof pass;
    esp_err_t rc=nvs_get_str(n,"key",pass,&size);
    if(rc==ESP_ERR_NVS_NOT_FOUND) {
        uint8_t random[12];
        bootloader_random_enable();
        esp_fill_random(random,sizeof random);
        bootloader_random_disable();
        for(size_t i=0;i<sizeof random;i++) snprintf(pass+2*i,3,"%02x",random[i]);
        rc=nvs_set_str(n,"key",pass);
        if(rc==ESP_OK) rc=nvs_commit(n);
        size=sizeof pass;
    }
    nvs_close(n);
    if(rc!=ESP_OK || size!=sizeof pass || strlen(pass)!=sizeof pass-1 ||
       strspn(pass,"0123456789abcdef")!=sizeof pass-1) return false;
    commands=xQueueCreate(1,sizeof(ServiceWifiCommand));
    snapshot_lock=xSemaphoreCreateMutex();
    provisioned=commands && snapshot_lock;
    return provisioned;
}
int service_wifi_key_line(char *out,size_t cap) {
    if(!provisioned) return snprintf(out,cap,"WIFI/1 ERR\n");
    return snprintf(out,cap,"WIFI/1 KEY %s %s\n",ssid,pass);
}
static esp_err_t ui(httpd_req_t *r) {
    httpd_resp_set_type(r,"text/html; charset=utf-8");
    httpd_resp_set_hdr(r,"Cache-Control","no-store");
    httpd_resp_set_hdr(r,"X-Content-Type-Options","nosniff");
    httpd_resp_set_hdr(r,"X-Frame-Options","DENY");
    return httpd_resp_send(r,(const char*)ui_start,ui_end-ui_start-1);
}
extern const unsigned char bench_start[] asm("_binary_bench_js_start");
extern const unsigned char bench_end[] asm("_binary_bench_js_end");
static esp_err_t bench_script(httpd_req_t *r){
    httpd_resp_set_type(r,"application/javascript; charset=utf-8");
    httpd_resp_set_hdr(r,"Cache-Control","no-store");
    return httpd_resp_send(r,(const char*)bench_start,bench_end-bench_start-1);
}
extern const unsigned char calibration_start[] asm("_binary_calibration_js_start");
extern const unsigned char calibration_end[] asm("_binary_calibration_js_end");
static esp_err_t calibration_script(httpd_req_t *r){
    httpd_resp_set_type(r,"application/javascript; charset=utf-8");
    httpd_resp_set_hdr(r,"Cache-Control","no-store");
    return httpd_resp_send(r,(const char*)calibration_start,calibration_end-calibration_start-1);
}
extern const unsigned char protocol_start[] asm("_binary_protocol_js_start");
extern const unsigned char protocol_end[] asm("_binary_protocol_js_end");
static esp_err_t protocol_script(httpd_req_t *r){
    httpd_resp_set_type(r,"application/javascript; charset=utf-8");
    httpd_resp_set_hdr(r,"Cache-Control","no-store");
    return httpd_resp_send(r,(const char*)protocol_start,protocol_end-protocol_start-1);
}
extern const unsigned char device_state_start[] asm("_binary_device_state_js_start");
extern const unsigned char device_state_end[] asm("_binary_device_state_js_end");
static esp_err_t device_state_script(httpd_req_t *r){
    httpd_resp_set_type(r,"application/javascript; charset=utf-8");
    httpd_resp_set_hdr(r,"Cache-Control","no-store");
    return httpd_resp_send(r,(const char*)device_state_start,device_state_end-device_state_start-1);
}
extern const unsigned char limits_start[] asm("_binary_limits_js_start");
extern const unsigned char limits_end[] asm("_binary_limits_js_end");
static esp_err_t limits_script(httpd_req_t *r){
    httpd_resp_set_type(r,"application/javascript; charset=utf-8");
    httpd_resp_set_hdr(r,"Cache-Control","no-store");
    return httpd_resp_send(r,(const char*)limits_start,limits_end-limits_start-1);
}
static esp_err_t status(httpd_req_t *r) {
    char local[sizeof snapshot];
    if(xSemaphoreTake(snapshot_lock,pdMS_TO_TICKS(50))!=pdTRUE)
        { httpd_resp_set_status(r,"503 Service Unavailable"); return httpd_resp_sendstr(r,"Busy"); }
    memcpy(local,snapshot,sizeof local);
    xSemaphoreGive(snapshot_lock);
    httpd_resp_set_type(r,"text/plain; charset=utf-8");
    httpd_resp_set_hdr(r,"Cache-Control","no-store");
    httpd_resp_set_hdr(r,"X-Content-Type-Options","nosniff");
    return httpd_resp_sendstr(r,local);
}
static esp_err_t command(httpd_req_t *r) {
    char header[64];
    if(httpd_req_get_hdr_value_str(r,"X-MQDR-Service",header,sizeof header)!=ESP_OK ||
       strcmp(header,"1") ||
       (httpd_req_get_hdr_value_str(r,"Origin",header,sizeof header)==ESP_OK &&
        strcmp(header,"http://192.168.4.1"))) {
        return httpd_resp_send_err(r,HTTPD_403_FORBIDDEN,"Local Service only");
    }
    if(!r->content_len || r->content_len>=64)
        return httpd_resp_send_err(r,HTTPD_400_BAD_REQUEST,"Bad command length");
    ServiceWifiCommand c={0};
    size_t got=0;
    while(got<r->content_len) {
        int n=httpd_req_recv(r,c.text+got,r->content_len-got);
        if(n<=0) return ESP_FAIL;
        got+=n;
    }
    for(size_t i=0;i<got;i++) if(c.text[i]<32 || c.text[i]>126)
        return httpd_resp_send_err(r,HTTPD_400_BAD_REQUEST,"Invalid command");
    c.at=esp_timer_get_time()/1000;
    if(xQueueSend(commands,&c,0)!=pdTRUE)
        { httpd_resp_set_status(r,"503 Service Unavailable"); return httpd_resp_sendstr(r,"Busy"); }
    httpd_resp_set_status(r,"202 Accepted");
    return httpd_resp_sendstr(r,"Queued");
}
void service_wifi_publish(const char *text) {
    if(!snapshot_lock || xSemaphoreTake(snapshot_lock,0)!=pdTRUE) return;
    snprintf(snapshot,sizeof snapshot,"%s",text);
    xSemaphoreGive(snapshot_lock);
}
bool service_wifi_receive(ServiceWifiCommand *c) {
    return commands && xQueueReceive(commands,c,0)==pdTRUE;
}
bool service_wifi_start(void) {
    if(!provisioned) return false;
    if(http) return true;
    if(!initialized) {
        if(esp_netif_init()!=ESP_OK || esp_event_loop_create_default()!=ESP_OK ||
           !esp_netif_create_default_wifi_ap()) return false;
        wifi_init_config_t init=WIFI_INIT_CONFIG_DEFAULT();
        if(esp_wifi_init(&init)!=ESP_OK || esp_wifi_set_storage(WIFI_STORAGE_RAM)!=ESP_OK ||
           esp_wifi_set_mode(WIFI_MODE_AP)!=ESP_OK) return false;
        initialized=true;
    }
    wifi_config_t cfg={0};
    memcpy(cfg.ap.ssid,ssid,strlen(ssid)); cfg.ap.ssid_len=strlen(ssid);
    memcpy(cfg.ap.password,pass,strlen(pass));
    cfg.ap.channel=6; cfg.ap.max_connection=1; cfg.ap.authmode=WIFI_AUTH_WPA2_PSK;
    cfg.ap.pmf_cfg.capable=true;
    if(esp_wifi_set_config(WIFI_IF_AP,&cfg)!=ESP_OK || esp_wifi_start()!=ESP_OK) return false;
    httpd_config_t h=HTTPD_DEFAULT_CONFIG();
    h.max_open_sockets=3; h.lru_purge_enable=true; h.recv_wait_timeout=1; h.send_wait_timeout=1;
    h.stack_size=6144;
    if(httpd_start(&http,&h)!=ESP_OK) goto fail;
    const httpd_uri_t routes[]={
        {.uri="/",.method=HTTP_GET,.handler=ui},
        {.uri="/bench.js",.method=HTTP_GET,.handler=bench_script},
        {.uri="/calibration.js",.method=HTTP_GET,.handler=calibration_script},
        {.uri="/protocol.js",.method=HTTP_GET,.handler=protocol_script},
        {.uri="/device_state.js",.method=HTTP_GET,.handler=device_state_script},
        {.uri="/limits.js",.method=HTTP_GET,.handler=limits_script},
        {.uri="/api/status",.method=HTTP_GET,.handler=status},
        {.uri="/api/command",.method=HTTP_POST,.handler=command},
    };
    for(size_t i=0;i<sizeof routes/sizeof routes[0];i++)
        if(httpd_register_uri_handler(http,&routes[i])!=ESP_OK) goto fail;
    return true;
fail:
    service_wifi_stop();
    return false;
}
void service_wifi_stop(void) {
    if(http) { httpd_stop(http); http=NULL; }
    if(initialized) (void)esp_wifi_stop();
    if(commands) xQueueReset(commands);
    service_wifi_publish("");
}
