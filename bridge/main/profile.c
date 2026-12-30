#include "profile.h"
#ifdef MQDR_SERVICE
#include "usb_adc.h"
#endif
#ifndef PROFILE_HOST_TEST
#include "nvs_flash.h"
#include "esp_app_desc.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "hal/usb_serial_jtag_ll.h"
#ifdef MQDR_SERVICE
#include "driver/usb_serial_jtag.h"
#include "driver/gpio.h"
#include "driver/ledc.h"
#include "esp_task_wdt.h"
#include "receiver.h"
#include "service_gate.h"
#include "service_wifi.h"
#include "service_bench.h"
#endif
#endif

#include "output_limits.h"
static OutputLimits limits;
static bool limits_ok,has_limits;
static char encoded[29];
static ServoTrim trim;
static bool trim_ok,has_trim;
static char trim_encoded[13];
static bool read_trim(void) {
    has_trim=false;decode_trim("150015001500",&trim);
    nvs_handle_t h;esp_err_t rc=nvs_open("mqdr",NVS_READONLY,&h);
    if(rc==ESP_ERR_NVS_NOT_FOUND)return true;
    if(rc!=ESP_OK)return false;
    char record[40];size_t size=sizeof record;
    rc=nvs_get_str(h,"trim",record,&size);nvs_close(h);
    if(rc==ESP_ERR_NVS_NOT_FOUND)return true;
    ServoTrim t;
    if(rc!=ESP_OK||size!=25||record[24]||strlen(record)!=24||!unpack(record)||strncmp(record,"T1 ",3)||
       !decode_trim(record+3,&t)||!limits_ok||!trim_fits(&t,&limits))return false;
    trim=t;has_trim=true;memcpy(trim_encoded,record+3,sizeof trim_encoded);return true;
}

static bool read_limits(void) {
    has_limits=false;
    if (!decode_limits("C100100020001000200010002000",&limits)) return false;
    nvs_handle_t h;
    esp_err_t rc=nvs_open("mqdr",NVS_READONLY,&h);
    if (rc==ESP_ERR_NVS_NOT_FOUND) return true;
    if (rc!=ESP_OK) return false;
    char record[48];
    size_t size=sizeof record;
    rc=nvs_get_str(h,"limits",record,&size);
    nvs_close(h);
    if (rc==ESP_ERR_NVS_NOT_FOUND) return true;
    if (rc!=ESP_OK || size!=41 || record[size-1] || strlen(record)!=40 ||
        !unpack(record) || strncmp(record,"L1 ",3) || !decode_limits(record+3,&limits)) return false;
    memcpy(encoded,record+3,sizeof encoded);
    has_limits=true;
    return true;
}
unsigned profile_us(int i,unsigned us) {
    return limit_us(&limits,limits_ok,i,trim_ok?trim_us(&trim,i,us):us);
}
static bool healthy,enabled;
static Calibration current;
static unsigned cal_mask;
static bool modern_cal;
static Calibration effective_points(void) { return nominal(current)?calibration_default():current; }
// A missing key is only a valid default at boot, never after a write.
static bool load_points(const char *expected) {
    Calibration points={0};
    unsigned mask=0;
    bool modern=false,on=false;
    nvs_handle_t h;
    esp_err_t rc=nvs_open("mqdr",NVS_READONLY,&h);
    char record[48];
    size_t size=sizeof record;
    if(rc==ESP_OK) {
        rc=nvs_get_str(h,"voltage",record,&size);
        nvs_close(h);
    }
    if(rc==ESP_ERR_NVS_NOT_FOUND) {
        if(expected) return false;
    } else {
        if(rc!=ESP_OK || !size || size>sizeof record || record[size-1] ||
           size!=strlen(record)+1 || (expected && strcmp(record,expected)) || !unpack(record)) return false;
        modern=!strncmp(record,"V8/1 ",5) || !strncmp(record,"V8/2 ",5);
        if(modern) {
            if(record[5]<'0' || record[5]>'3' || record[6]!=' ' ||
               !parse_point_values(record+7,&points)) return false;
            mask=record[5]-'0';
            if(!calibration_profile_valid(points,mask)) return false;
        } else {
            if(strncmp(record,"V7/1 ",5) && strncmp(record,"V7/2 ",5)) return false;
            if(strcmp(record+5,"NONE")) {
                if(!parse_points(record+5,&points)) return false;
                mask=3;
            }
        }
        on=record[3]=='2';
    }
    // Publish only after validating the whole record.
    current=points;
    cal_mask=mask;
    modern_cal=modern;
    enabled=on;
    return true;
}
unsigned profile_calibration_mask(void) { return healthy ? cal_mask : 0; }
bool profile_tx(Calibration *out) {
    if(!healthy || !enabled || !calibration_profile_valid(effective_points(),cal_mask)) return false;
    *out=effective_points();
    return true;
}
void profile_init(void) {
    bool ready=nvs_flash_init()==ESP_OK;
    healthy=ready && load_points(NULL);
    limits_ok=ready && read_limits();
    trim_ok=ready && read_trim();
}
static int seal(char *line,int n) {
    if(n<=0 || n>52) return 0;
    return n+snprintf(line+n,12," %08" PRIx32 "\n",checksum(line));
}
int firmware_status(char *line,const char *role,const char *token) {
    const char *version=esp_app_get_description()->version;
    return seal(line,snprintf(line,64,"FW1 %s %s %.31s",role,token,version));
}
int limits_status(char *line,const char *role,const char *token) {
    const char *data=!limits_ok ? "BAD" : has_limits ? encoded : "NONE";
    return seal(line,snprintf(line,64,"L1 %s %s %s",role,token,data));
}
int trim_status(char *line,const char *role,const char *token) {
    return seal(line,snprintf(line,64,"T1 %s %s %s",role,token,!trim_ok?"BAD":has_trim?trim_encoded:"150015001500"));
}
int calibration_status(char *line,const char *role,const char *token) {
    if(!healthy)return seal(line,snprintf(line,64,"V8 %s %s BAD",role,token));
    char points[25];csv(points,effective_points());
    return seal(line,snprintf(line,64,"V8 %s %s %u %s",role,token,cal_mask,points));
}
int profile_status(char *line,const char *role,const char *token) {
    char points[25]="NONE";
    if(!healthy) strcpy(points,"BAD");
    else if(cal_mask==3&&calibrated(current)) csv(points,current);
    const char *state="OFF";
    if(healthy && enabled) {
#ifdef MQDR_SERVICE
        state="ON";
#else
        state=tx_state();
#endif
    }
    return seal(line,snprintf(line,64,"V7/1 %s %s %s %s",role,token,points,state));
}
#ifndef MQDR_SERVICE
int profile_result(char *line,int mv) {
    unsigned pack;
    if(!healthy || cal_mask!=3 || !calibrated(current)) return 0;
    if(mv<current.adc_low || mv>current.adc_high || !voltage(current,mv,&pack)) pack=0;
    return seal(line,snprintf(line,64,"V7/1 MV %d %u",mv,pack));
}
#else
static int service_adc_line(char *line,const char *token,UsbAdc sample,int64_t now) {
    if (!healthy || now<sample.at_ms || now-sample.at_ms>=250) return 0;
    if (sample.mv<ADC_MIN_MV || sample.mv>ADC_MAX_MV)
        return seal(line,snprintf(line,64,"ADC/1 S %s NA",token));
    return seal(line,snprintf(line,64,"ADC/1 S %s %d",token,sample.mv));
}
static bool parse_limits(char *line,const char *token) {
    char prefix[24];
    snprintf(prefix,sizeof prefix,"L1 SET %s ",token);
    OutputLimits checked;
    return unpack(line) && !strncmp(line,prefix,strlen(prefix)) &&
        decode_limits(line+strlen(prefix),&checked);
}
static bool save_limits(const char *data) {
    OutputLimits checked;
    if (!healthy || !decode_limits(data,&checked) || (trim_ok && !trim_fits(&trim,&checked))) return false;
    char record[48];
    snprintf(record,sizeof record,"L1 %s",data);
    uint32_t crc=checksum(record);
    snprintf(record+strlen(record),10," %08" PRIx32,crc);
    nvs_handle_t h;
    if (nvs_open("mqdr",NVS_READWRITE,&h)!=ESP_OK) return false;
    bool ok=nvs_set_str(h,"limits",record)==ESP_OK && nvs_commit(h)==ESP_OK;
    nvs_close(h);
    return ok && read_limits() && has_limits && !strcmp(encoded,data);
}
static bool parse_trim_write(char *line,const char *token) {
    char prefix[24];snprintf(prefix,sizeof prefix,"T1 SET %s ",token);
    ServoTrim t;
    return unpack(line)&&!strncmp(line,prefix,strlen(prefix))&&limits_ok&&decode_trim(line+strlen(prefix),&t)&&trim_fits(&t,&limits);
}
static bool save_trim(const char *data) {
    ServoTrim t;
    if(!healthy||!limits_ok||!decode_trim(data,&t)||!trim_fits(&t,&limits))return false;
    char record[40];snprintf(record,sizeof record,"T1 %s",data);
    snprintf(record+strlen(record),10," %08" PRIx32,checksum(record));
    nvs_handle_t h;if(nvs_open("mqdr",NVS_READWRITE,&h)!=ESP_OK)return false;
    bool ok=nvs_set_str(h,"trim",record)==ESP_OK&&nvs_commit(h)==ESP_OK;nvs_close(h);
    if(!ok)return false;
    trim_ok=read_trim();return trim_ok&&has_trim&&!strcmp(trim_encoded,data);
}
static bool store_points(const char *record) {
    nvs_handle_t h;
    if(nvs_open("mqdr",NVS_READWRITE,&h)!=ESP_OK) return false;
    bool ok=nvs_set_str(h,"voltage",record)==ESP_OK && nvs_commit(h)==ESP_OK;
    nvs_close(h);
    // An ambiguous write or readback requires a successful reload before further edits.
    healthy=ok && load_points(record);
    return healthy;
}
static bool save(Calibration c,bool on) {
    if(!healthy || (!nominal(c) && !calibrated(c))) return false;
    char points[25],record[48];
    if(nominal(c)) strcpy(points,"NONE");
    else csv(points,c);
    snprintf(record,sizeof record,"V7/%d %s",on?2:1,points);
    uint32_t crc=checksum(record);
    snprintf(record+strlen(record),10," %08" PRIx32,crc);
    return store_points(record);
}
static bool save_calibration(Calibration c,unsigned mask,bool on) {
    if(!healthy||!calibration_profile_valid(c,mask))return false;
    char points[25],record[48];csv(points,c);
    snprintf(record,sizeof record,"V8/%d %u %s",on?2:1,mask,points);
    snprintf(record+strlen(record),10," %08" PRIx32,checksum(record));
    return store_points(record);
}
static bool capture_point(const char *data,UsbAdc sample,int64_t now) {
    unsigned point;int adc,pack,n=0;
    if(sscanf(data,"%1u %4d %5d%n",&point,&adc,&pack,&n)!=3||data[n]||point>1||
       now<sample.at_ms||now-sample.at_ms>1000||sample.mv!=adc)return false;
    Calibration c=effective_points();
    if(point==0){c.adc_low=adc;c.pack_low=pack;}else{c.adc_high=adc;c.pack_high=pack;}
    return save_calibration(c,cal_mask|(1u<<point),false);
}
#ifndef PROFILE_HOST_TEST
static void emit(char *line,int n) {
    if(n>0 && n<64 && usb_serial_jtag_ll_txfifo_writable()) {
        if(usb_serial_jtag_ll_write_txfifo((uint8_t*)line,n)) usb_serial_jtag_ll_txfifo_flush();
    }
}
static QueueHandle_t adc_slot;
void usb_adc_publish(int mv) {
    UsbAdc sample={mv,esp_timer_get_time()/1000};
    xQueueOverwrite(adc_slot,&sample);
}
// The Service executable never initializes the receiver or sends CRSF.
#define SERVICE_LED_GPIO 15
_Static_assert(SERVICE_LED_GPIO!=RX_PIN && SERVICE_LED_GPIO!=S1 && SERVICE_LED_GPIO!=S2 &&
               SERVICE_LED_GPIO!=S3 && SERVICE_LED_GPIO!=ESC && SERVICE_LED_GPIO!=1 &&
               SERVICE_LED_GPIO!=14,"Service LED pin conflict");
static ServiceBench bench;
static bool pwm_live,usb_owner;
static int64_t stop_due;
static unsigned applied;
static unsigned saved_center(unsigned ch){return ch==3?1000:trim_ok?trim.center[ch]:1500;}
static unsigned pwm_duty(unsigned us) { return (us*16384u+10000)/20000; }
static bool pwm_write(unsigned us) {
    if(!pwm_live) return false;
    bool ok=ledc_set_duty(LEDC_LOW_SPEED_MODE,bench.channel,pwm_duty(us))==ESP_OK &&
            ledc_update_duty(LEDC_LOW_SPEED_MODE,bench.channel)==ESP_OK;
    if(ok) applied=us;
    return ok;
}
static void pwm_stop(int64_t now) {
    bench.active=false;
    if(!pwm_live) return;
    if(!pwm_write(saved_center(bench.channel))) {
        (void)ledc_stop(LEDC_LOW_SPEED_MODE,bench.channel,0);
        pwm_live=false;
        (void)esp_task_wdt_delete(NULL);
        return;
    }
    if(!stop_due) stop_due=now+300;
}
static bool pwm_arm(unsigned channel,int64_t now) {
    if(pwm_live || !healthy || !limits_ok || !bench_arm(&bench,channel,now)) return false;
    const int pins[]={S1,S2,S3,ESC};
    ledc_timer_config_t t={.speed_mode=LEDC_LOW_SPEED_MODE,.timer_num=LEDC_TIMER_0,
        .freq_hz=50,.duty_resolution=LEDC_TIMER_14_BIT,.clk_cfg=LEDC_AUTO_CLK};
    ledc_channel_config_t c={.gpio_num=pins[channel],.speed_mode=LEDC_LOW_SPEED_MODE,
        .channel=channel,.timer_sel=LEDC_TIMER_0,.duty=pwm_duty(saved_center(channel))};
    if(ledc_timer_config(&t)!=ESP_OK || esp_task_wdt_add(NULL)!=ESP_OK) {
        bench.active=false;return false;
    }
    if(ledc_channel_config(&c)!=ESP_OK) {
        (void)esp_task_wdt_delete(NULL);bench.active=false;return false;
    }
    applied=saved_center(channel);bench.requested=applied;
    pwm_live=true;stop_due=0;return true;
}
static void pwm_tick(bool permitted,int64_t now) {
    if(!pwm_live) return;
    if(!permitted || !bench_alive(&bench,now)) pwm_stop(now);
    if(bench.active) {
        unsigned want=bench_limited_target(&bench,&limits,limits_ok,now);
        // Limit slew during test; stop is immediate.
        unsigned next=want>applied+25 ? applied+25 : applied>want+25 ? applied-25 : want;
        if(!pwm_write(next)) pwm_stop(now);
    } else if(stop_due && now>=stop_due) {
        (void)ledc_stop(LEDC_LOW_SPEED_MODE,bench.channel,0);
        pwm_live=false;stop_due=0;
        (void)esp_task_wdt_delete(NULL);
    }
    if(pwm_live) (void)esp_task_wdt_reset();
}
static bool bench_command(char *cmd,const char *token,int64_t now) {
    if(!unpack(cmd)) return false;
    char expected[32];
    snprintf(expected,sizeof expected,"B1 STOP %s",token);
    if(!strcmp(cmd,expected)) {pwm_stop(now);return true;}
    unsigned channel=9,us=0;
    int n=0;
    snprintf(expected,sizeof expected,"B1 ARM %s ",token);
    if(!strncmp(cmd,expected,strlen(expected)) &&
       sscanf(cmd+strlen(expected),"%u%n",&channel,&n)==1 && cmd[strlen(expected)+n]==0)
        return pwm_arm(channel,now);
    snprintf(expected,sizeof expected,"B1 HOLD %s ",token);
    if(!strncmp(cmd,expected,strlen(expected)) &&
       sscanf(cmd+strlen(expected),"%u %u%n",&channel,&us,&n)==2 &&
       cmd[strlen(expected)+n]==0)
        return bench_hold(&bench,channel,us,now);
    return false;
}
static bool usb_center_command(char *cmd,const char *token,int64_t now) {
    unsigned channel=9,us=0;
    if(!unpack(cmd)) return false;
    char prefix[32];snprintf(prefix,sizeof prefix,"C2 HOLD %s ",token);
    if(!strncmp(cmd,prefix,strlen(prefix))) {
        int n=0;if(sscanf(cmd+strlen(prefix),"%u %u%n",&channel,&us,&n)!=2||cmd[strlen(prefix)+n]||channel>2||us<1000||us>2000||!usb_owner)return false;
        return bench_hold(&bench,channel,us,now);
    }
    switch(bench_center_parse(cmd,token,&channel)) {
    case CENTER_ARM:
        if(!pwm_arm(channel,now)) return false;
        usb_owner=true;return true;
    case CENTER_HOLD: return usb_owner && bench_hold(&bench,channel,saved_center(channel),now);
    case CENTER_STOP:
        if(pwm_live && !usb_owner) return false;
        pwm_stop(now);return true;
    default: return false;
    }
}
static bool usb_motor_command(char *cmd,const char *token,int64_t now){
    unsigned us=0;if(!unpack(cmd))return false;
    switch(bench_motor_parse(cmd,token,&us)){
    case CENTER_ARM: if(!pwm_arm(3,now))return false;usb_owner=true;return true;
    case CENTER_HOLD:return usb_owner&&bench_hold(&bench,3,us,now);
    case CENTER_STOP:if(pwm_live&&(!usb_owner||bench.channel!=3))return false;pwm_stop(now);return true;
    default:return false;
    }
}
static bool apply_setting(char *cmd,const char *token,bool *success,UsbAdc sample,int64_t now) {
    Calibration c;
    bool toggle=!strncmp(cmd,"V7/1 TX ",8);
    bool on=false,valid=false;
    bool setting=!strncmp(cmd,"L1 SET ",7);
    bool trimming=!strncmp(cmd,"T1 SET ",7);
    if(!healthy || pwm_live) return false;
    if(!strncmp(cmd,"V8 SET ",7)) {
        char prefix[24];snprintf(prefix,sizeof prefix,"V8 SET %s ",token);
        if(!unpack(cmd)||strncmp(cmd,prefix,strlen(prefix)))return false;
        *success=capture_point(cmd+strlen(prefix),sample,now);return true;
    }
    if(trimming) valid=parse_trim_write(cmd,token);
    else if(setting) valid=parse_limits(cmd,token);
    else if(toggle && unpack(cmd)) {
        char expected[32];snprintf(expected,sizeof expected,"V7/1 TX %s 1",token);
        on=!strcmp(cmd,expected);expected[strlen(expected)-1]='0';
        valid=on || !strcmp(cmd,expected);c=current;
    } else if(!toggle) valid=parse_write(cmd,token,&c);
    if(!valid) return false;
    if(trimming) { *success=save_trim(cmd+16);trim_ok=read_trim(); }
    else if(setting) { *success=save_limits(cmd+16);limits_ok=read_limits();trim_ok=read_trim(); }
    else if(toggle && modern_cal) *success=save_calibration(current,cal_mask,on);
    else *success=save(c,on);
    return true;
}
void app_main(void) {
    profile_init();
    bool prepared=service_wifi_prepare();
    gpio_config_t led={.pin_bit_mask=1ULL<<SERVICE_LED_GPIO,.mode=GPIO_MODE_OUTPUT};
    bool led_ok=gpio_config(&led)==ESP_OK;
    if(led_ok) gpio_set_level(SERVICE_LED_GPIO,0);
    adc_slot=xQueueCreate(1,sizeof(UsbAdc));
    if(adc_slot) battery_start();
    char token[9],line[64],cmd[64],status[384];
    snprintf(token,sizeof token,"%08" PRIx32,esp_random());
    int used=0;
    bool firmware_pending=false;
    int64_t due=0,last=0,extra=-1,next_wifi_try=0,next_snapshot=0,next_center=0,next_trim=0,next_motor=0,next_cal=0;
    bool active=false,previous_usb=false;
    ServiceWifiGate gate={0};
    UsbAdc sample={0};
    bool have_sample=false,usb_sample_pending=false;
    for(;;) {
        int64_t now=esp_timer_get_time()/1000;
        bool usb=usb_serial_jtag_is_connected();
        const bool wifi_allowed=service_wifi_allowed(&gate,now,usb);
        // Safety action precedes any potentially blocking network/NVS operation.
        bool was_armed=bench.active;
        pwm_tick(bench_transport_allowed(usb_owner,usb,active,wifi_allowed),now);
        if(usb!=previous_usb) {
            previous_usb=usb;used=0;due=now;extra=-1;next_center=now;
            snprintf(token,sizeof token,"%08" PRIx32,esp_random());
        }
        if(was_armed && !bench.active) snprintf(token,sizeof token,"%08" PRIx32,esp_random());
        if(active && !wifi_allowed) {
            if(led_ok) gpio_set_level(SERVICE_LED_GPIO,0);
            service_wifi_stop();active=false;
            snprintf(token,sizeof token,"%08" PRIx32,esp_random());
        }
        if(!active && wifi_allowed && prepared && !pwm_live && now>=next_wifi_try) {
            active=service_wifi_start();
            next_wifi_try=now+5000;
        }
        if(led_ok) gpio_set_level(SERVICE_LED_GPIO,service_wifi_led(active,now));
        uint8_t input[64];
        int n=usb_serial_jtag_ll_read_rxfifo(input,sizeof input);
        if(now-last>500) used=0;
        if(n) last=now;
        for(int i=0;i<n;i++) {
            if(input[i]!='\n') {
                if(input[i]<32 || input[i]>126) used=64;
                else if(used<64) cmd[used++]=input[i];
                continue;
            }
            if(usb && !active && used>0 && used<64) {
                cmd[used]=0;
                bool success;
                if(!strncmp(cmd,"C1 ",3)||!strncmp(cmd,"C2 ",3)||!strncmp(cmd,"M1 ",3)) {
                    bool motor=!strncmp(cmd,"M1 ",3),stop=!strncmp(cmd,"C1 STOP ",8)||!strncmp(cmd,"M1 STOP ",8),was=bench.active;
                    bool accepted=motor?usb_motor_command(cmd,token,now):usb_center_command(cmd,token,now);
                    if(!accepted && usb_owner) pwm_stop(now);
                    if((accepted && stop) || (was && !bench.active)) {
                        snprintf(token,sizeof token,"%08" PRIx32,esp_random());due=now;extra=-1;
                    }
                } else if(!strcmp(cmd,"WIFI/1 KEY")) {
                    emit(line,service_wifi_key_line(line,sizeof line));
                } else if(apply_setting(cmd,token,&success,sample,now)) {
                    extra=-1;
                    emit(line,seal(line,snprintf(line,sizeof line,"V7/1 %s %s",success?"OK":"ERR",token)));
                    snprintf(token,sizeof token,"%08" PRIx32,esp_random());due=now+200;
                }
            }
            used=0;
        }
        ServiceWifiCommand request;
        if(active && wifi_allowed && service_wifi_receive(&request) &&
           now>=request.at && now-request.at<150) {
            bool success;
            if(!strncmp(request.text,"B1 ",3)) {
                bool stop=!strncmp(request.text,"B1 STOP ",8),was=bench.active;
                bool accepted=bench_command(request.text,token,now);
                if(accepted && !strncmp(request.text,"B1 ARM ",7)) usb_owner=false;
                if(!accepted) pwm_stop(now);
                // Reject any delayed ARM/HOLD from the previous test after STOP or timeout.
                if((accepted && stop) || (was && !bench.active))
                    snprintf(token,sizeof token,"%08" PRIx32,esp_random());
            } else if(apply_setting(request.text,token,&success,sample,now)) {
                snprintf(token,sizeof token,"%08" PRIx32,esp_random());
            }
        }
        UsbAdc fresh;
        bool new_sample=adc_slot && xQueueReceive(adc_slot,&fresh,0)==pdTRUE;
        if(new_sample) { sample=fresh;have_sample=true;usb_sample_pending=true; }
        if(usb && !active) {
            if(now>=due) {
                emit(line,profile_status(line,"S",token));due=now+700;extra=now+100;firmware_pending=true;
            } else if(extra>=0 && now>=extra) {
                emit(line,limits_status(line,"S",token));extra=-1;
            } else if(now>=next_cal && usb_serial_jtag_ll_txfifo_writable()) {
                emit(line,calibration_status(line,"S",token));next_cal=now+350;
            } else if(now>=next_trim && usb_serial_jtag_ll_txfifo_writable()) {
                emit(line,trim_status(line,"S",token));next_trim=now+350;
            } else if(now>=next_motor && usb_serial_jtag_ll_txfifo_writable()) {
                emit(line,seal(line,snprintf(line,sizeof line,"M1 S %s 2",token)));next_motor=now+350;
            } else if(now>=next_center && usb_serial_jtag_ll_txfifo_writable()) {
                emit(line,seal(line,snprintf(line,sizeof line,"C1 S %s %u %u %u",token,
                    usb_owner && bench.active,usb_owner?bench.channel:0,usb_owner && pwm_live?applied:0)));
                next_center=now+100;
            } else if(usb_sample_pending && usb_serial_jtag_ll_txfifo_writable()) {
                emit(line,service_adc_line(line,token,sample,now));usb_sample_pending=false;
            } else if(firmware_pending && usb_serial_jtag_ll_txfifo_writable()) {
                emit(line,firmware_status(line,"S",token));firmware_pending=false;
            }
        }
        if(active && now>=next_snapshot) {
            char a[64]="",b[64]="",c[64]="",d[64]="",e[64]="";
            (void)profile_status(a,"S",token);(void)limits_status(b,"S",token);
            if(have_sample) (void)service_adc_line(c,token,sample,now);
            (void)trim_status(d,"S",token);(void)calibration_status(e,"S",token);
            snprintf(status,sizeof status,"%s%s%s%s%sB1 S %s %u %u %u\n",
                     a,b,c,d,e,token,bench.active,bench.channel,pwm_live?applied:0);
            size_t offset=strlen(status);
            if(sizeof status-offset>=64) (void)firmware_status(status+offset,"S",token);
            service_wifi_publish(status);next_snapshot=now+100;
        }
        vTaskDelay(pdMS_TO_TICKS(20));
    }
}
#endif
#endif
