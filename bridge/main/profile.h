#pragma once
#include "battery.h"
#include <stdio.h>
#include <string.h>
#include <inttypes.h>
static inline uint32_t checksum(const char *p) {
    uint32_t c=~0u;
    while(*p) {
        c^=(unsigned char)*p++;
        for(int i=0;i<8;i++) c=(c>>1)^((c&1)?0xedb88320u:0);
    }
    return ~c;
}
static inline void csv(char *b,Calibration c) {
    snprintf(b,25,"%d,%d,%d,%d",c.adc_low,c.pack_low,c.adc_high,c.pack_high);
}
static inline bool parse_point_values(const char *s,Calibration *out) {
    int v[4]={0};
    for(int i=0;i<4;i++) {
        if(*s<'1'||*s>'9') return false;
        int n=0;
        while(*s>='0' && *s<='9') {
            if(++n>5) return false;
            v[i]=10*v[i]+*s++-'0';
        }
        if(*s++!=(i==3?0:',')) return false;
    }
    *out=(Calibration){v[0],v[1],v[2],v[3]};
    return true;
}
static inline bool parse_points(const char *s,Calibration *out) { return parse_point_values(s,out)&&calibrated(*out); }
static inline bool unpack(char *s) {
    char *end=strrchr(s,' ');
    if(!end) return false;
    *end++=0;
    char hex[9];
    snprintf(hex,sizeof hex,"%08" PRIx32,checksum(s));
    return !strcmp(end,hex);
}
static inline bool parse_write(char *line,const char *token,Calibration *out) {
    char prefix[32];
    snprintf(prefix,sizeof prefix,"V7/1 SET %s ",token);
    return unpack(line) && !strncmp(line,prefix,strlen(prefix)) &&
           parse_points(line+strlen(prefix),out);
}

static inline bool nominal(Calibration c) {
    return !c.adc_low && !c.pack_low && !c.adc_high && !c.pack_high;
}
static inline bool battery_allowed(bool enabled, Calibration c,int mv,int64_t elapsed,uint8_t frame[12]) {
    unsigned pack;
    if(!enabled || elapsed<0 || elapsed>=250 || mv<ADC_MIN_MV || mv>ADC_MAX_MV) return false;
    if(nominal(c)) pack=7u*(unsigned)mv;
    else if(mv<c.adc_low || mv>c.adc_high || !voltage(c,mv,&pack)) return false;
    return battery_frame(pack,frame);
}
// A partial/default profile can supply an estimate in the existing safe telemetry bounds.
static inline bool battery_allowed_estimate(Calibration c,unsigned mask,int mv,int64_t elapsed,uint8_t frame[12]) {
    unsigned pack;
    return mask<3 && elapsed>=0 && elapsed<250 &&
           calibration_estimate(c,mask,mv,&pack) && battery_frame(pack,frame);
}
unsigned profile_calibration_mask(void);
bool profile_tx(Calibration *out);
const char *tx_state(void);
