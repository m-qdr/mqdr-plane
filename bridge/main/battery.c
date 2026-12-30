#include "battery.h"

bool battery_average(const int *samples,size_t count,int *average_mv) {
    if(!samples || !average_mv || count!=ADC_SAMPLE_COUNT) return false;
    int sum=0,lo=ADC_MAX_MV,hi=ADC_MIN_MV;
    for(size_t i=0;i<count;i++) {
        int mv=samples[i];
        if(mv<ADC_MIN_MV || mv>ADC_MAX_MV) return false;
        if(mv<lo) lo=mv;
        if(mv>hi) hi=mv;
        sum+=mv;
    }
    if(hi-lo>ADC_MAX_SPREAD_MV) return false;
    *average_mv=(sum+ADC_SAMPLE_COUNT/2)/ADC_SAMPLE_COUNT;
    return true;
}

// Physical calibration pairs in mV, never substitute nominal readings.
bool calibrated(Calibration c) {
    if(c.adc_low<1100 || c.adc_low>1600 || c.adc_high<1601 || c.adc_high>ADC_MAX_MV ||
       c.pack_low<8500 || c.pack_low>11000 || c.pack_high<11500 || c.pack_high>12600)
        return false;
    int d=c.adc_high-c.adc_low, p=c.pack_high-c.pack_low;
    return d>=200 && 67*d<=10*p && 10*p<=73*d &&
           c.adc_low*67<=10*c.pack_low && 10*c.pack_low<=c.adc_low*73 &&
           c.adc_high*67<=10*c.pack_high && 10*c.pack_high<=c.adc_high*73;
}

Calibration calibration_default(void) { return (Calibration){1300,9000,1800,12600}; }
// A missing point has the nominal anchor, never the measured flag.
bool calibration_profile_valid(Calibration c,unsigned mask) {
    if(mask>3 || c.adc_low<1100 || c.adc_low>1600 || c.adc_high<1601 || c.adc_high>1900) return false;
    if(!(mask&1) && (c.adc_low!=1300 || c.pack_low!=9000)) return false;
    if(!(mask&2) && (c.adc_high!=1800 || c.pack_high!=12600)) return false;
    if((mask&1) && (c.pack_low<7000 || c.pack_low>12600)) return false;
    if((mask&2) && (c.pack_high<7000 || c.pack_high>12600)) return false;
    int d=c.adc_high-c.adc_low,p=c.pack_high-c.pack_low;
    return (mask!=3 || (d>=200 && 67*d<=10*p && 10*p<=73*d)) &&
      67*c.adc_low<=10*c.pack_low && 10*c.pack_low<=73*c.adc_low &&
      67*c.adc_high<=10*c.pack_high && 10*c.pack_high<=73*c.adc_high;
}
// Only the mask distinguishes an actual measurement from an identical default anchor.
bool calibration_estimate(Calibration c,unsigned mask,int adc_mv,unsigned *pack_mv) {
    if(!pack_mv || adc_mv<ADC_MIN_MV || adc_mv>ADC_MAX_MV || !calibration_profile_valid(c,mask))
        return false;
    int d,n;
    if(mask==1 || mask==2) {
        d=mask==1 ? c.adc_low : c.adc_high;
        n=adc_mv*(mask==1 ? c.pack_low : c.pack_high);
    } else {
        d=c.adc_high-c.adc_low;
        n=c.pack_low*d+(adc_mv-c.adc_low)*(c.pack_high-c.pack_low);
    }
    *pack_mv=(unsigned)((n+d/2)/d);
    return true;
}

bool voltage(Calibration c,int adc_mv,unsigned *pack_mv) {
    unsigned mv;
    if(!pack_mv || !calibration_estimate(c,3,adc_mv,&mv) || mv<7500 || mv>12900) return false;
    *pack_mv=mv;
    return true;
}

bool battery_frame(unsigned mv,uint8_t out[12]) {
    if(!out || mv<7500 || mv>12900) return false;
    unsigned dv=(mv+50)/100;
    out[0]=0xc8; out[1]=10; out[2]=8;
    out[3]=dv>>8; out[4]=dv&255;
    for(int i=5;i<=10;i++) out[i]=0; // no current, consumed mAh or SOC sensor
    uint8_t crc=0;
    for(int i=2;i<=10;i++) {
        crc^=out[i];
        for(int bit=0;bit<8;bit++) crc=(crc<<1)^((crc&128)?0xd5:0);
    }
    out[11]=crc;
    return true;
}
