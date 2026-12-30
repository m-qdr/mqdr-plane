#include "receiver.h"
#include <string.h>

static void safe(Receiver *r) {
    r->valid=r->armed=r->ready=false;
    r->low_since=-1;
    memset(r->ch,0,sizeof r->ch);
    r->us[0]=r->us[1]=r->us[2]=1500;
    r->us[3]=1000;
}

void tick(Receiver *r,int64_t ms) {
    if(ms-r->last_lq>=500 || (r->valid && ms-r->last_rc>=100)) r->linked=false;
    if(!r->linked || !r->valid) safe(r);
    if(ms-r->last_byte>=4) r->used=0;
}

static uint8_t crc(const uint8_t *p,unsigned n) {
    uint8_t c=0;
    while(n--) {
        c ^= *p++;
        for(int i=0;i<8;i++) c=(c<<1)^((c&128)?0xd5:0);
    }
    return c;
}

static void channels(Receiver *r,const uint8_t *p,int64_t ms) {
    if(!r->linked) return;
    unsigned ch[5];
    for(unsigned i=0;i<5;i++) {
        unsigned b=i*11/8;
        unsigned v=((p[b]|p[b+1]<<8|p[b+2]<<16)>>(i*11%8))&2047;
        if(v<100 || v>1900) { safe(r); return; }
        if(v<172) v=172;
        if(v>1811) v=1811;
        ch[i]=1000+((v-172)*1000+819)/1639;
    }
    memcpy(r->ch,ch,sizeof ch);
    r->accepted++;
    r->last_rc=ms;
    r->valid=true;
    r->us[0]=ch[0]; r->us[1]=ch[1]; r->us[2]=ch[3];
    bool low=ch[2]<=1020;
    if(ch[4]<1200 && low) {
        r->armed=false;
        if(r->low_since<0) r->low_since=ms;
        r->ready=ms-r->low_since>=500;
    } else {
        if(ch[4]<=1800) r->armed=false;
        else if(r->ready && low) r->armed=true;
        r->ready=false;
        r->low_since=-1;
    }
    r->us[3]=r->armed && !low ? ch[2] : 1000;
}

void feed(Receiver *r,uint8_t byte,int64_t ms) {
    tick(r,ms);
    r->last_byte=ms;
    r->buf[r->used++]=byte;
    uint8_t *p=r->buf;
    while(r->used) {
        unsigned drop=1;
        if(p[0]==0xc8) {
            if(r->used<2) return;
            unsigned len=p[1];
            // Reject impossible fixed-size headers before waiting for the payload.
            bool mismatch=r->used>=3 && ((p[2]==0x16 && len!=24) ||
                                         (p[2]==0x14 && len!=12));
            if(len>=2 && len<=62 && !mismatch) {
                if(r->used<len+2) return;
                if(crc(p+2,len-1)==p[len+1]) {
                    drop=len+2;
                    if(p[2]==0x14 && len==12) {
                        r->linked=p[5]>0 && p[5]<=100;
                        r->lq=r->linked?p[5]:0;
                        r->last_lq=ms;
                        if(!r->linked) safe(r);
                    }
                    if(p[2]==0x16 && len==24) channels(r,p+3,ms);
                }
            }
        }
        r->used-=drop;
        memmove(p,p+drop,r->used);
    }
}

bool batch(Receiver *r,const uint8_t *data,int count,int64_t prev,int64_t now) {
    bool ok=now>=prev && now-prev<50 && count>=0 && count<512 && (!count || data);
    if(!ok) *r=(Receiver){0};
    else for(int i=0;i<count;i++) feed(r,data[i],now);
    tick(r,now);
    return ok;
}
