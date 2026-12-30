#pragma once
#include "battery.h"
#include <stdio.h>
typedef struct { int mv; int64_t at_ms; } UsbAdc;
void usb_adc_publish(int mv);

// Invalid windows clear the display, never substitute a voltage.
static inline int usb_adc_line(char *dst,size_t cap,UsbAdc sample,int64_t now) {
    if(now<sample.at_ms || now-sample.at_ms>=250) return 0;
    int n;
    if(sample.mv<ADC_MIN_MV || sample.mv>ADC_MAX_MV)
        n=snprintf(dst,cap,"ADC/1 ADC1_CH1 unavailable\n");
    else
        n=snprintf(dst,cap,"ADC/1 ADC1_CH1 mV=%d (USB)\n",sample.mv);
    return n>0 && (size_t)n<cap ? n : 0;
}
