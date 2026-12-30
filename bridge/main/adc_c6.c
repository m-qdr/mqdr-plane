#include "battery.h"
#include "receiver.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_adc/adc_cali_scheme.h"
#ifdef MQDR_UNIFIED
#include "usb_adc.h"
#include "profile.h"
#include "esp_timer.h"
#include <stdatomic.h>
static atomic_uint last_sent;
const char *tx_state(void) {
    unsigned stamp=atomic_load(&last_sent);
    if(stamp==UINT32_MAX) return "FAULT";
    return stamp && (uint32_t)(esp_timer_get_time()/1000)-stamp<1300 ? "SENT":"WAIT";
}
#endif
#ifdef MQDR_SERVICE
#if defined(MQDR_UNIFIED) || defined(MQDR_TELEMETRY)
#error Service must not include radio transmitters
#endif
#include "usb_adc.h"
#include "esp_timer.h"
#else
#include "driver/uart.h"
#endif
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "soc/adc_channel.h"
#include <stdio.h>

#if !CONFIG_IDF_TARGET_ESP32C6
#error Only for ESP32-C6FH4 Super Mini
#endif
enum { TX_C6=14, ADC_C6=1 };
#define FREE_PIN(x) ((x)!=RX_PIN && (x)!=S1 && (x)!=S2 && (x)!=S3 && (x)!=ESC)
_Static_assert(FREE_PIN(14) && FREE_PIN(1) && ADC1_CHANNEL_1_GPIO_NUM==1,"C6 pin conflict");

#ifdef MQDR_TELEMETRY
static const Calibration cal={CAL_POINTS};
#endif
static void sample(void *arg) {
    (void)arg;
#ifdef MQDR_TELEMETRY
    bool ready=calibrated(cal);
#endif
    adc_oneshot_unit_handle_t unit=NULL;
    adc_cali_handle_t curve=NULL;
    adc_oneshot_unit_init_cfg_t init={.unit_id=ADC_UNIT_1};
    adc_oneshot_chan_cfg_t cfg={.atten=ADC_ATTEN_DB_12,.bitwidth=ADC_BITWIDTH_DEFAULT};
    adc_cali_curve_fitting_config_t fit={.unit_id=ADC_UNIT_1,.chan=ADC_CHANNEL_1,
        .atten=ADC_ATTEN_DB_12,.bitwidth=ADC_BITWIDTH_DEFAULT};
    if(adc_oneshot_new_unit(&init,&unit)!=ESP_OK ||
       adc_oneshot_config_channel(unit,ADC_CHANNEL_1,&cfg)!=ESP_OK ||
       adc_cali_create_scheme_curve_fitting(&fit,&curve)!=ESP_OK) goto stop;
#ifdef MQDR_UNIFIED
    Calibration points={0};
    bool tx=profile_tx(&points);
    const unsigned mask=profile_calibration_mask();
    if(tx && uart_set_pin(UART_NUM_1,TX_C6,-1,-1,-1)!=ESP_OK) {
        tx=false;
        atomic_store(&last_sent,UINT32_MAX);
    }
#elif defined(MQDR_TELEMETRY)
    if(ready && uart_set_pin(UART_NUM_1,TX_C6,-1,-1,-1)!=ESP_OK) goto stop;
#endif
    for(;;) {
        int samples[ADC_SAMPLE_COUNT],adc;
#if defined(MQDR_UNIFIED) || defined(MQDR_SERVICE)
        int64_t start=esp_timer_get_time()/1000;
#endif
        size_t n=0;
        for(;n<ADC_SAMPLE_COUNT;n++) {
            int raw,mv;
            vTaskDelay(pdMS_TO_TICKS(10));
            if(adc_oneshot_read(unit,ADC_CHANNEL_1,&raw)!=ESP_OK || raw<=0 || raw>=4095 ||
               adc_cali_raw_to_voltage(curve,raw,&mv)!=ESP_OK || mv<ADC_MIN_MV || mv>ADC_MAX_MV) break;
            samples[n]=mv;
        }
#ifdef MQDR_SERVICE
        // Discard a window delayed by a flash operation. USB is owned by app_main.
        int64_t elapsed=esp_timer_get_time()/1000-start;
        usb_adc_publish(elapsed>=0 && elapsed<250 && battery_average(samples,n,&adc) ? adc : 0);
#elif defined(MQDR_UNIFIED)
        int mv=battery_average(samples,n,&adc) ? adc : 0;
        usb_adc_publish(mv);
        if(tx) {
            uint8_t bytes[12];
            int64_t elapsed=esp_timer_get_time()/1000-start;
            bool valid=mask==3 ? battery_allowed(true,points,mv,elapsed,bytes)
                               : battery_allowed_estimate(points,mask,mv,elapsed,bytes);
            if(!valid)
                atomic_store(&last_sent,0);
            else if(uart_tx_chars(UART_NUM_1,(const char*)bytes,sizeof bytes)!=sizeof bytes) {
                atomic_store(&last_sent,UINT32_MAX);
                tx=false;
            } else atomic_store(&last_sent,(unsigned)(esp_timer_get_time()/1000));
        }
#else
        if(battery_average(samples,n,&adc)) {
            unsigned pack;
            uint8_t frame[12];
            if(ready && voltage(cal,adc,&pack) && battery_frame(pack,frame)) {
                if(uart_tx_chars(UART_NUM_1,(const char*)frame,sizeof frame)!=sizeof frame) goto stop;
            }
        }
#endif
#ifdef MQDR_SERVICE
        vTaskDelay(pdMS_TO_TICKS(540));
#elif defined(MQDR_UNIFIED)
        vTaskDelay(pdMS_TO_TICKS(840));
#else
        vTaskDelay(pdMS_TO_TICKS(ready?340:840));
#endif
    }
stop:
    if(curve) (void)adc_cali_delete_scheme_curve_fitting(curve);
    if(unit) (void)adc_oneshot_del_unit(unit);
    vTaskDelete(NULL);
}
void battery_start(void) {
    (void)xTaskCreate(sample,"battery",4096,NULL,1,NULL);
}
