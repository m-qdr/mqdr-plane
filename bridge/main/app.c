#ifdef MQDR_ADC
#include "battery.h"
#endif
#include <stdio.h>
#if CONFIG_IDF_TARGET_ESP32C6 && CONFIG_ESP_CONSOLE_USB_SERIAL_JTAG
#include "hal/usb_serial_jtag_ll.h"
#include "diagnostic.h"
#define USB_DIAGNOSTIC 1
#endif
#include "esp_task_wdt.h"
#include "soc/soc_caps.h"
#include "receiver.h"
#include "driver/uart.h"
#include "driver/ledc.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include "freertos/queue.h"

#ifdef MQDR_UNIFIED
#if !defined(USB_DIAGNOSTIC) || !defined(MQDR_ADC) || defined(MQDR_TELEMETRY)
#error Unified mode requires C6 USB and ADC without radio telemetry
#endif
#include "usb_adc.h"
#include "output_limits.h"
void profile_init(void);
int firmware_status(char *,const char *,const char *);
int profile_status(char *,const char *,const char *);
int calibration_status(char *,const char *,const char *);
int profile_result(char *,int);
static QueueHandle_t readings;
void usb_adc_publish(int mv) {
    UsbAdc sample={mv,esp_timer_get_time()/1000};
    xQueueOverwrite(readings,&sample);
}
#define FAST_MODE "cal12020"
#else
#define FAST_MODE "base"
#endif

#if defined(USB_DIAGNOSTIC) && (!defined(MQDR_ADC) || defined(MQDR_UNIFIED))
#define FAST_USB 1
#include "monitor.h"
#define REPORT_MS MONITOR_MS
// Logger task only. Yield between packets, never wait for endpoint readiness.
static bool send_packet(const char *data,int size,bool next) {
    if(next) vTaskDelay(pdMS_TO_TICKS(2));
    int n=usb_serial_jtag_ll_write_txfifo((const uint8_t *)data,size);
    if(n) usb_serial_jtag_ll_txfifo_flush();
    return n==size;
}
#else
#define REPORT_MS 1000
#endif

typedef struct { Receiver r; unsigned ticks[4]; int64_t at; } Snapshot;
static QueueHandle_t reports;
static void logger(void *unused) {
    (void)unused;
    Snapshot s;
#ifdef USB_DIAGNOSTIC
    Diagnostic diag={0};
#ifdef FAST_USB
    int64_t status_due=0;
#endif
#endif
    for(;;) {
        if(xQueueReceive(reports,&s,portMAX_DELAY)!=pdTRUE) continue;
        const Receiver *r=&s.r;
#ifdef USB_DIAGNOSTIC
        uint8_t input[64];
        int n=usb_serial_jtag_ll_read_rxfifo(input,sizeof input);
        for(int i=0;i<n;i++) diagnostic_byte(&diag,input[i]);
#ifdef FAST_USB
        if(esp_timer_get_time()/1000-s.at>=MONITOR_MS ||
           !usb_serial_jtag_ll_txfifo_writable()) continue;
        if(!monitor_send(r,s.ticks,diag.compact,send_packet)) continue;
        bool report_status=s.at>=status_due;
        if(report_status) {
            char status[MONITOR_PACKET];
            int len=snprintf(status,sizeof status,"MQDR/1 C6 " FAST_MODE " compact=%d\n",diag.compact);
            if(len>0 && len<MONITOR_PACKET && send_packet(status,len,true))
                status_due=s.at+1000;
            else continue;
#ifdef MQDR_UNIFIED
            len=profile_status(status,"R","00000000");
            if(len) (void)send_packet(status,len,true);
            len=calibration_status(status,"R","00000000");
            if(len) (void)send_packet(status,len,true);
            len=limits_status(status,"R","00000000");
            if(len) (void)send_packet(status,len,true);
            len=trim_status(status,"R","00000000");
            if(len) (void)send_packet(status,len,true);
#endif
        }
#ifdef MQDR_UNIFIED
        UsbAdc sample;
        if(readings && xQueueReceive(readings,&sample,0)==pdTRUE) {
            char line[MONITOR_PACKET];
            int len=usb_adc_line(line,sizeof line,sample,esp_timer_get_time()/1000);
            if(len && send_packet(line,len,true)) {
                len=profile_result(line,sample.mv);
                if(len) (void)send_packet(line,len,true);
            }
        }
        if(report_status) {
            char line[MONITOR_PACKET];
            int len=firmware_status(line,"R","00000000");
            if(len) (void)send_packet(line,len,true);
        }
#endif
        continue;
#else
#ifdef MQDR_TELEMETRY
#define DIAG_MODE "telemetry"
#else
#define DIAG_MODE "cal12020"
#endif
        printf("MQDR/1 C6 " DIAG_MODE " compact=%d\n",diag.compact);
        if(diag.compact) {
            printf("CRSF valid=%d frames=%u LQ=%u ARM=%d CH=%u,%u,%u,%u,%u\n",
                r->valid,r->accepted,r->linked?r->lq:0,r->armed,
                r->ch[0],r->ch[1],r->ch[2],r->ch[3],r->ch[4]);
            continue;
        }
#endif
#endif
        printf("CRSF valid=%d frames=%u LQ=%u ARM=%d CH=%u,%u,%u,%u,%u PWM=%u,%u,%u,%u ticks=%u,%u,%u,%u\n",
            r->valid,r->accepted,r->linked?r->lq:0,r->armed,
            r->ch[0],r->ch[1],r->ch[2],r->ch[3],r->ch[4],
            r->us[0],r->us[1],r->us[2],r->us[3],
            s.ticks[0],s.ticks[1],s.ticks[2],s.ticks[3]);
    }
}

_Static_assert(SOC_LEDC_CHANNEL_NUM>=4 && SOC_LEDC_TIMER_BIT_WIDTH>=14,"LEDC");
#define PWM_PINS ((1ULL<<S1)|(1ULL<<S2)|(1ULL<<S3)|(1ULL<<ESC))
_Static_assert((SOC_GPIO_VALID_OUTPUT_GPIO_MASK & PWM_PINS)==PWM_PINS,"PWM GPIO");
_Static_assert(SOC_GPIO_VALID_GPIO_MASK & (1ULL<<RX_PIN),"RX GPIO");
static unsigned duty(unsigned us) { return (us*16384u+10000)/20000; }
void app_main(void) {
#ifdef MQDR_UNIFIED
    profile_init();
#endif
    const int pins[]={S1,S2,S3,ESC};
    Receiver r={0};
    tick(&r,0);
    ledc_timer_config_t t={.speed_mode=LEDC_LOW_SPEED_MODE,.timer_num=LEDC_TIMER_0,
        .freq_hz=50,.duty_resolution=LEDC_TIMER_14_BIT,.clk_cfg=LEDC_AUTO_CLK};
    ESP_ERROR_CHECK(ledc_timer_config(&t));
    for(int i=0;i<4;i++) {
        ledc_channel_config_t c={.gpio_num=pins[i],.speed_mode=LEDC_LOW_SPEED_MODE,
            .channel=i,.timer_sel=LEDC_TIMER_0,.duty=duty(r.us[i])};
#ifdef MQDR_UNIFIED
        c.duty=duty(profile_us(i,r.us[i]));
#endif
        ESP_ERROR_CHECK(ledc_channel_config(&c));
    }
    uart_config_t u={.baud_rate=420000,.data_bits=UART_DATA_8_BITS,.parity=UART_PARITY_DISABLE,
        .stop_bits=UART_STOP_BITS_1,.source_clk=UART_SCLK_DEFAULT};
    ESP_ERROR_CHECK(uart_param_config(UART_NUM_1,&u));
    ESP_ERROR_CHECK(uart_set_pin(UART_NUM_1,-1,RX_PIN,-1,-1));
    ESP_ERROR_CHECK(uart_driver_install(UART_NUM_1,2048,0,0,NULL,0));
    ESP_ERROR_CHECK(esp_task_wdt_add(NULL));
    vTaskPrioritySet(NULL,4);
#ifdef MQDR_UNIFIED
    readings=xQueueCreate(1,sizeof(UsbAdc));
#endif
    reports=xQueueCreate(1,sizeof(Snapshot));
    if(reports && xTaskCreate(logger,"status",4096,NULL,1,NULL)!=pdPASS) {
        vQueueDelete(reports);
        reports=NULL;
    }
#ifdef MQDR_UNIFIED
    if(readings && reports) battery_start();
#elif defined(MQDR_ADC)
    battery_start();
#endif
    int64_t prev=esp_timer_get_time()/1000;
    int64_t report=prev+500;
    for(;;) {
        uint8_t bytes[512];
        int n=uart_read_bytes(UART_NUM_1,bytes,sizeof bytes,0);
        int64_t now=esp_timer_get_time()/1000;
        bool flush=!batch(&r,bytes,n,prev,now);
        prev=now;
        Receiver output=r;
#ifdef MQDR_UNIFIED
        for(int i=0;i<4;i++) output.us[i]=profile_us(i,r.us[i]);
#endif
        // Single writer. The combined duty API requires the IDF fade service.
        for(int i=0;i<4;i++) {
            ESP_ERROR_CHECK(ledc_set_duty(LEDC_LOW_SPEED_MODE,i,duty(output.us[i])));
            ESP_ERROR_CHECK(ledc_update_duty(LEDC_LOW_SPEED_MODE,i));
        }
        if(flush) ESP_ERROR_CHECK(uart_flush_input(UART_NUM_1));
        if(reports && now>=report) {
            Snapshot s={.r=output,.at=now};
            for(int i=0;i<4;i++) s.ticks[i]=ledc_get_duty(LEDC_LOW_SPEED_MODE,i);
            xQueueOverwrite(reports,&s);
            report=now+REPORT_MS;
        }
        ESP_ERROR_CHECK(esp_task_wdt_reset());
        vTaskDelay(2);
    }
}
