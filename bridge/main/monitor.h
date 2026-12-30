#pragma once
#include "receiver.h"
#include <stdio.h>

// One currently serviced snapshot. No retry or replay after a busy endpoint.
// Keep USB packets short (<64) so each flush terminates a transaction.
enum { MONITOR_MS=50, MONITOR_PACKET=64 };
typedef bool (*MonitorSend)(const char *,int,bool);

static inline bool monitor_send(const Receiver *r,const unsigned ticks[4],
                                bool compact,MonitorSend send) {
    char b[MONITOR_PACKET];
    // A leading LF resynchronizes a reader after a dropped tail.
    int n=snprintf(b,sizeof b,"\nCRSF valid=%d frames=%u LQ=%u ARM=%d ",
        r->valid,r->accepted,r->linked?r->lq:0,r->armed);
    if(n<=0 || n>=MONITOR_PACKET || !send(b,n,false)) return false;
    // Withhold CH5 until the final packet. A lost tail cannot form a
    // complete five-channel snapshot when the next leading LF arrives.
    n=snprintf(b,sizeof b,"CH=%u,%u,%u,%u,",r->ch[0],r->ch[1],r->ch[2],r->ch[3]);
    if(n<=0 || n>=MONITOR_PACKET || !send(b,n,true)) return false;
    if(compact) n=snprintf(b,sizeof b,"%u\n",r->ch[4]);
    else n=snprintf(b,sizeof b,"%u PWM=%u,%u,%u,%u ticks=%u,%u,%u,%u\n",
        r->ch[4],r->us[0],r->us[1],r->us[2],r->us[3],
        ticks[0],ticks[1],ticks[2],ticks[3]);
    return n>0 && n<MONITOR_PACKET && send(b,n,true);
}
