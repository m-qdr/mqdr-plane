#include "monitor.h"
#include "usb_adc.h"
#include <assert.h>
#include <limits.h>
#include <string.h>

static unsigned calls,fail;
static char line[192];
static bool packet(const char *data,int size,bool next) {
    assert(size>0 && size<64 && (size_t)size==strlen(data));
    assert(next==(calls!=0));
    if(++calls==fail) return false;
    strcat(line,data);
    printf("%s|",data);
    return true;
}
int main(void) {
    Receiver r={.valid=true,.linked=true,.lq=100,.accepted=UINT_MAX,
        .ch={1000,1500,1600,1700,1988},.us={2000,2000,2000,2000}};
    const unsigned ticks[]={16383,16383,16383,16383};
    assert(MONITOR_MS==50);
    for(int compact=0;compact<=1;compact++) {
        for(fail=3;;fail--) {
            calls=0;
            line[0]=0;
            assert(monitor_send(&r,ticks,compact,packet)==(fail==0));
            assert(calls==(fail?fail:3));
            if(!fail) break;
            assert(!strstr(line,",1988"));
        }
        assert(strstr(line,"CH=1000,1500,1600,1700,1988"));
        assert((strstr(line," PWM=")==NULL)==compact);
        assert(line[strlen(line)-1]=='\n');
    }
    char b[MONITOR_PACKET];
    assert(!usb_adc_line(b,sizeof b,(UsbAdc){1400,100},350));
    assert(!usb_adc_line(b,sizeof b,(UsbAdc){1400,101},100));
    assert(!usb_adc_line(b,8,(UsbAdc){1400,100},100));
    for(int mv=0;mv<=2000;mv++) {
        int len=usb_adc_line(b,sizeof b,(UsbAdc){mv,100},349);
        assert(len>0 && len<64);
        assert((strstr(b,"unavailable")!=NULL)==(mv<1000 || mv>1900));
    }
    assert(usb_adc_line(b,sizeof b,(UsbAdc){1500,100},101));
    assert(!strcmp(b,"ADC/1 ADC1_CH1 mV=1500 (USB)\n"));
    printf("MQDR/1 C6 cal12020 compact=1\n|%s|",b);
}
