/* Independent polynomial-division vector, CH1..5 = 172,992,1811,1811,1811. */
static const uint8_t golden[]={200,24,22,172,0,223,196,39,62,113,240,129,15,
    124,224,3,31,248,192,7,62,240,129,15,124,16};
static void armed_start(void) {
    r=(Receiver){0};
    for(int t=0;t<=500;t+=20) { link(t,100); rc(t,172,0,0); }
    rc(501,172,1,0);
    rc(502,1811,1,0);
    assert(r.armed && r.us[3]==2000);
}
static void audit(void) {
    uint8_t backlog[512]={0};
    for(int i=0;i<4;i++) {
        armed_start();
        int count=i==0?-1:i==1?512:0;
        assert(!batch(&r,backlog,count,502,i==2?552:i==3?501:503));
        assert(!r.linked && !r.armed && !r.valid && !r.used && r.us[3]==1000);
        link(560,95); rc(561,1811,1,0);
        assert(!r.armed && r.us[3]==1000);
    }
    armed_start();
    assert(batch(&r,backlog,0,502,551) && r.armed);
    assert(batch(&r,backlog,0,551,600) && r.armed);
    assert(batch(&r,backlog,0,600,602) && !r.armed && r.us[3]==1000);
    armed_start();
    feed(&r,200,503); feed(&r,62,503); feed(&r,22,503);
    link(503,0);
    assert(!r.armed && !r.valid && r.us[3]==1000);
    armed_start();
    tick(&r,601); assert(r.armed);
    tick(&r,602); rc(603,1811,1,0);
    assert(!r.valid && !r.linked && r.us[3]==1000);
    link(604,50); rc(605,1811,1,0);
    assert(r.valid && !r.armed && r.us[3]==1000);
    armed_start();
    for(int t=550;t<=999;t+=49) rc(t,1811,1,0);
    tick(&r,999); assert(r.armed);
    tick(&r,1000); assert(!r.valid && !r.armed && r.us[3]==1000);
    armed_start(); rc(510,0,1,0); assert(!r.valid && !r.armed);
    armed_start(); rc(510,1811,0,0); assert(!r.armed && r.us[3]==1000);
    for(unsigned k=0;k<sizeof golden;k++) {
        r=(Receiver){0}; link(0,50);
        for(unsigned i=0;i<k;i++) feed(&r,golden[i],0);
        tick(&r,4); assert(!r.used && !r.valid);
        for(unsigned i=0;i<sizeof golden;i++) feed(&r,golden[i],5);
        assert(r.valid && r.accepted==1 && r.ch[2]==2000 && r.us[3]==1000);
    }
    for(unsigned bit=0;bit<8*sizeof golden;bit++) {
        r=(Receiver){0}; link(0,50);
        for(unsigned i=0;i<sizeof golden;i++)
            feed(&r,golden[i]^(i==bit/8 ? 1u<<(bit%8):0),0);
        assert(!r.valid && !r.accepted && !r.armed);
    }
    r=(Receiver){0};
    unsigned seed=7;
    for(int i=0;i<1000000;i++) {
        seed=seed*1664525u+1013904223u;
        feed(&r,seed>>24,i/10);
        assert(r.used<sizeof r.buf && !r.armed && r.us[3]==1000);
    }
    puts("PASS truncations=26 bit-flips=208 noise=1000000 recovery and deadlines");
}
