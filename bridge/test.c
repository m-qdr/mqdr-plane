#include "receiver.h"
#include <assert.h>
#include <stdio.h>
static Receiver r;
static void frame(int t,unsigned type,unsigned char *data,int n,int corrupt) {
    unsigned crc=0;
    feed(&r,200,t); feed(&r,n+2,t);
    for(int j=-1;j<n;j++) {
        int b=j<0?(int)type:data[j];
        feed(&r,b,t);
        crc^=b;
        for(int i=0;i<8;i++) {
            crc<<=1;
            if(crc&256) crc^=0x1d5;
        }
    }
    feed(&r,crc^corrupt,t);
}
static void link(int t,int lq) {
    uint8_t d[10]={0,0,lq};
    frame(t,20,d,10,0);
}
static void rc(int t,int gas,int arm,int bad) {
    uint8_t d[22]={0};
    int ch[5]={172,992,gas,1811,arm?1811:172};
    for(int i=0;i<55;i++) d[i/8]|=((ch[i/11]>>(i%11))&1)<<(i%8);
    frame(t,22,d,22,bad);
}
#include "audit.inc"
#include "diagnostic.h"
static void send_line(Diagnostic *d,const char *s) {
    while(*s) diagnostic_byte(d,*s++);
}
int main(void) {
    Diagnostic d={0};
    send_line(&d,"MQDR/2 COMPACT 1\nMQDR/1 COMPACT 10\nMQDR/1 ARM 1\n");
    send_line(&d,"xxxxxxxxxxxxxxxxxxxxxxxxxxxxMQDR/1 COMPACT 1\nMQDR/1 COMP");
    assert(!d.compact);
    send_line(&d,"ACT 1\nMQDR/1 COMPACT 2\n");
    assert(d.compact);
    send_line(&d,"MQDR/1 COMPACT 0\n");
    assert(!d.compact);
    int pins[]={RX_PIN,S1,S2,S3,ESC};
    for(int i=0;i<5;i++){
        for(int j=0;j<i;j++) assert(pins[i]!=pins[j]);
    }
    tick(&r,0);
    rc(1,1811,1,0);
    assert(!r.valid && r.us[3]==1000);
    link(2,95);
    feed(&r,200,3); feed(&r,255,3);
    rc(3,1811,1,0);
    assert(r.valid && r.us[0]==1000 && r.us[1]==1500 && r.us[2]==2000 && r.us[3]==1000);
    for(int t=10;t<=510;t+=10) {link(t,90);rc(t,172,0,0);}
    rc(520,172,1,0); assert(r.armed && r.us[3]==1000);
    rc(530,1811,1,0); assert(r.us[3]==2000);
    rc(590,172,0,1); assert(r.last_rc==530);
    tick(&r,630); assert(!r.armed && r.us[3]==1000 && r.us[0]==1500);
    rc(635,1811,1,0); assert(!r.armed);
    for(int t=640;t<=1140;t+=10){link(t,80);rc(t,172,0,0);}
    rc(1150,1811,1,0); assert(!r.armed);
    rc(1160,172,1,0); assert(!r.armed);
    link(1170,0); assert(!r.valid);
    link(1180,80);
    for(int t=1180;t<=1680;t+=10) rc(t,172,0,0);
    assert(!r.linked && !r.valid);
    audit();
    puts("PASS GPIO, CRSF, CRC, AETR, ARM, RC timeout, LQ loss");
}
