#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include <stdio.h>
#include "output_limits.h"
enum { BENCH_LEASE_MS=300, BENCH_MOTOR_SETTLE_MS=2000, BENCH_MOTOR_MAX_US=2000, BENCH_SERVO_MAX_MS=120000, BENCH_MOTOR_MAX_MS=15000 };
typedef struct {
    bool active;
    unsigned channel, requested;
    int64_t started, last;
} ServiceBench;
static inline unsigned bench_safe(unsigned channel) { return channel==3 ? 1000 : 1500; }
static inline bool bench_alive(const ServiceBench *b,int64_t now) {
    return b->active && now>=b->last && now-b->last<BENCH_LEASE_MS &&
           now>=b->started && now-b->started<(b->channel==3?BENCH_MOTOR_MAX_MS:BENCH_SERVO_MAX_MS);
}
static inline bool bench_arm(ServiceBench *b,unsigned channel,int64_t now) {
    if(b->active || channel>3) return false;
    *b=(ServiceBench){.active=true,.channel=channel,.requested=bench_safe(channel),.started=now,.last=now};
    return true;
}
static inline bool bench_hold(ServiceBench *b,unsigned channel,unsigned us,int64_t now) {
    if(!bench_alive(b,now) || channel!=b->channel || us<1000 || us>2000) return false;
    if(channel==3 && us>BENCH_MOTOR_MAX_US) return false;
    b->requested=us;b->last=now;
    return true;
}
static inline unsigned bench_target(const ServiceBench *b,int64_t now) {
    if(!bench_alive(b,now) || (b->channel==3 && now-b->started<BENCH_MOTOR_SETTLE_MS))
        return bench_safe(b->channel);
    return b->requested;
}

// Raw physical servo pulse is bounded by the stored mechanical endpoints;
// motor requests are transformed exactly once by the stored Clip/Scale profile.
static inline unsigned bench_limited_target(const ServiceBench *b,const OutputLimits *limits,bool ok,int64_t now){
    return limit_us(limits,ok,(int)b->channel,bench_target(b,now));
}

// USB center protocol only allows servo 0..2 at the fixed neutral value.
typedef enum { CENTER_INVALID, CENTER_ARM, CENTER_HOLD, CENTER_STOP } CenterAction;
static inline CenterAction bench_center_parse(const char *body,const char *token,unsigned *channel) {
    char expected[32];
    snprintf(expected,sizeof expected,"C1 STOP %s",token);
    if(!strcmp(body,expected)) return CENTER_STOP;
    for(int hold=0;hold<=1;hold++) {
        snprintf(expected,sizeof expected,"C1 %s %s ",hold?"HOLD":"ARM",token);
        size_t n=strlen(expected);
        if(!strncmp(body,expected,n) && body[n]>='0' && body[n]<='2' && !body[n+1]) {
            *channel=(unsigned)(body[n]-'0');return hold?CENTER_HOLD:CENTER_ARM;
        }
    }
    return CENTER_INVALID;
}
static inline bool bench_transport_allowed(bool usb_owner,bool usb,bool wifi_active,bool wifi_allowed) {
    return usb_owner ? usb && !wifi_active : wifi_active && wifi_allowed && !usb;
}

// USB ESC uses a distinct command family, never the servo trim command.
static inline CenterAction bench_motor_parse(const char *body,const char *token,unsigned *us){
    char expected[32];snprintf(expected,sizeof expected,"M1 ARM %s",token);
    if(!strcmp(body,expected))return CENTER_ARM;
    snprintf(expected,sizeof expected,"M1 STOP %s",token);if(!strcmp(body,expected))return CENTER_STOP;
    snprintf(expected,sizeof expected,"M1 HOLD %s ",token);size_t n=strlen(expected);
    if(strncmp(body,expected,n))return CENTER_INVALID;
    const char *p=body+n;unsigned v=0;
    for(int i=0;i<4;i++){if(p[i]<'0'||p[i]>'9')return CENTER_INVALID;v=v*10+(unsigned)(p[i]-'0');}
    if(p[4]||v<1000||v>2000)return CENTER_INVALID;
    *us=v;return CENTER_HOLD;
}
