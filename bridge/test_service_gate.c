#include <assert.h>
#include <stdio.h>
#include "service_gate.h"
#include "service_bench.h"
int main(void) {
    ServiceWifiGate g={0};
    assert(!service_wifi_allowed(&g,0,false));
    assert(!service_wifi_allowed(&g,29999,false));
    assert(service_wifi_allowed(&g,30000,false));
    assert(!service_wifi_allowed(&g,30001,true));
    assert(!service_wifi_allowed(&g,40000,true));
    assert(!service_wifi_allowed(&g,40001,false));
    assert(!service_wifi_allowed(&g,70000,false));
    assert(service_wifi_allowed(&g,70001,false));
    assert(!service_wifi_allowed(&g,1,false));
    assert(!service_wifi_led(false,0) && service_wifi_led(true,0) && !service_wifi_led(true,125) && service_wifi_led(true,250));
    ServiceBench b={0};
    assert(!bench_hold(&b,3,1200,0));
    assert(!bench_arm(&b,4,0));
    assert(bench_arm(&b,3,0));
    assert(!bench_arm(&b,0,1));
    assert(!bench_hold(&b,0,1500,1));
    assert(!bench_hold(&b,3,2001,1));
    for(int t=100;t<=2000;t+=100) {
        assert(bench_hold(&b,3,1200,t));
        assert(bench_target(&b,t)==(t<2000?1000:1200));
    }
    assert(bench_target(&b,2299)==1200 && bench_target(&b,2300)==1000);
    assert(!bench_hold(&b,3,1200,2300));
    b=(ServiceBench){0};assert(bench_arm(&b,3,0));
    for(int t=100;t<15000;t+=100){assert(bench_hold(&b,3,2000,t));assert(bench_target(&b,t)==(t<2000?1000:2000));}
    assert(!bench_alive(&b,15000) && bench_target(&b,15000)==1000);
    b=(ServiceBench){0};
    assert(bench_arm(&b,0,0) && bench_hold(&b,0,1800,20));
    assert(bench_target(&b,100)==1800 && bench_target(&b,320)==1500);
    assert(!bench_hold(&b,0,1600,-1));
    b=(ServiceBench){0};assert(bench_arm(&b,1,0));
    for(int t=100;t<120000;t+=100) assert(bench_hold(&b,1,1500,t));
    assert(!bench_alive(&b,120000) && !bench_hold(&b,1,1500,120000));
    unsigned ch=9;
    assert(bench_center_parse("C1 ARM abcd1234 0","abcd1234",&ch)==CENTER_ARM && ch==0);
    assert(bench_center_parse("C1 HOLD abcd1234 2","abcd1234",&ch)==CENTER_HOLD && ch==2);
    assert(bench_center_parse("C1 STOP abcd1234","abcd1234",&ch)==CENTER_STOP);
    assert(bench_center_parse("C1 ARM abcd1234 3","abcd1234",&ch)==CENTER_INVALID);
    assert(bench_center_parse("C1 HOLD abcd1234 2 1700","abcd1234",&ch)==CENTER_INVALID);
    assert(bench_center_parse("C1 ARM abcd1235 1","abcd1234",&ch)==CENTER_INVALID);
    assert(bench_transport_allowed(true,true,false,false));
    assert(!bench_transport_allowed(true,false,true,true));
    assert(!bench_transport_allowed(false,true,true,false));
    assert(bench_transport_allowed(false,false,true,true));
    unsigned us=0;
    assert(bench_motor_parse("M1 ARM abcd1234","abcd1234",&us)==CENTER_ARM);
    assert(bench_motor_parse("M1 HOLD abcd1234 2000","abcd1234",&us)==CENTER_HOLD&&us==2000);
    assert(bench_motor_parse("M1 HOLD abcd1234 2001","abcd1234",&us)==CENTER_INVALID);
    assert(bench_motor_parse("M1 HOLD abcd1234 1000 3","abcd1234",&us)==CENTER_INVALID);
    assert(bench_motor_parse("M1 ARM abcd1235","abcd1234",&us)==CENTER_INVALID);
    OutputLimits limits;assert(decode_limits("C060110019001200180013001700",&limits));
    b=(ServiceBench){0};assert(bench_arm(&b,0,0));assert(bench_hold(&b,0,1000,10));
    assert(bench_limited_target(&b,&limits,true,10)==1100);
    assert(bench_hold(&b,0,1900,20)&&bench_limited_target(&b,&limits,true,20)==1900);
    assert(bench_hold(&b,0,2000,30)&&bench_limited_target(&b,&limits,true,30)==1900);
    b=(ServiceBench){0};assert(bench_arm(&b,3,0));
    for(int t=100;t<=2000;t+=100){assert(bench_hold(&b,3,2000,t));assert(bench_limited_target(&b,&limits,true,t)==(t<2000?1000:1600));}
    assert(bench_hold(&b,3,1500,2010)&&bench_limited_target(&b,&limits,true,2010)==1500);
    limits.scale=true;assert(bench_limited_target(&b,&limits,true,2010)==1300);
    assert(bench_hold(&b,3,2000,2020)&&bench_limited_target(&b,&limits,true,2020)==1600);
    assert(bench_limited_target(&b,&limits,false,2020)==1000&&bench_limited_target(&b,&limits,true,2320)==1000);
    puts("PASS stored servo endpoints, Clip/Scale motor cap, zero and stale command");
    puts("PASS Service test lease, single channel, motor delay and cap, timeout");
    puts("PASS Service Wi-Fi 30-second fallback, USB precedence and 4 Hz LED");
}
