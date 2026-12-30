#include "battery.h"
#include <assert.h>
#include <limits.h>
#include <string.h>
#include <stdio.h>
int main(void) {
    // Synthetic only. Never use these points for a physical board.
    const Calibration c={1400,9800,1800,12600};
    assert(!calibrated((Calibration){1650,9900,2100,12600}));
    assert(calibrated((Calibration){1390,9900,1769,12600}));
    assert(calibrated((Calibration){1439,9900,1831,12600}));
    assert(!calibrated((Calibration){1400,9800,1770,12600}));
    assert(!calibrated((Calibration){1400,9800,1830,12600}));
    assert(!calibrated((Calibration){1540,9900,1960,12600}));
    assert(!calibrated((Calibration){1297,9900,1651,12600}));
    unsigned m=0;
    uint8_t frame[12];
    assert(!calibrated((Calibration){0}));
    assert(!calibrated((Calibration){1500,9900,1500,12600}));
    assert(!calibrated((Calibration){1500,9900,2000,11700}));
    assert(!voltage((Calibration){0},1909,&m));
    assert(!voltage(c,0,&m) && !voltage(c,INT_MAX,&m));
    assert(!voltage(c,1843,&m) && !voltage(c,1071,&m));
    assert(voltage(c,1400,&m) && m==9800);
    assert(voltage(c,1586,&m) && m==11102);
    assert(voltage(c,1800,&m) && m==12600);
    // The same numeric anchors represent four distinct measurement states.
    Calibration anchors=calibration_default();
    const unsigned expected_mv[]={10440,10385,10500,10440};
    for(unsigned mask=0;mask<4;mask++) {
        unsigned estimate;
        assert(calibration_estimate(anchors,mask,1500,&estimate) && estimate==expected_mv[mask]);
    }
    assert(!calibration_estimate(anchors,4,1500,&m));
    assert(!calibration_estimate(anchors,1,INT_MAX,&m));
    assert(!calibration_estimate(anchors,2,1500,NULL));
    assert(!calibration_profile_valid((Calibration){1300,8840,1800,12240},1));
    assert(!calibration_profile_valid((Calibration){1300,8840,1800,12240},2));
    assert(!calibration_profile_valid((Calibration){1300,8709,1800,12600},1));
    assert(!calibration_profile_valid((Calibration){1300,9000,1800,12059},2));
    assert(!calibration_profile_valid((Calibration){1500,10500,1699,11893},3));
    assert(calibration_profile_valid((Calibration){1500,10500,1700,11900},3));
    const uint8_t expected[]={0xc8,10,8,0,126,0,0,0,0,0,0,0x7f};
    assert(battery_frame(m,frame) && !memcmp(expected,frame,12));
    assert(!battery_frame(0,frame) && !battery_frame(12901,frame));
    assert(battery_frame(11149,frame) && frame[4]==111);
    assert(battery_frame(11150,frame) && frame[4]==112);
    int samples[ADC_SAMPLE_COUNT],average=123;
    const int edges[]={999,1000,1831,1900,1901,1960};
    for(size_t j=0;j<sizeof edges/sizeof edges[0];j++) {
        for(int i=0;i<ADC_SAMPLE_COUNT;i++) samples[i]=edges[j];
        assert(battery_average(samples,ADC_SAMPLE_COUNT,&average)==(j>=1 && j<=3));
    }
    for(int i=0;i<ADC_SAMPLE_COUNT;i++) samples[i]=1650;
    assert(battery_average(samples,ADC_SAMPLE_COUNT,&average) && average==1650);
    samples[0]=1590;
    assert(battery_average(samples,ADC_SAMPLE_COUNT,&average) && average==1646);
    samples[0]=1589;
    assert(!battery_average(samples,ADC_SAMPLE_COUNT,&average) && average==1646);
    samples[0]=1000;
    assert(!battery_average(samples,ADC_SAMPLE_COUNT,&average));
    samples[0]=INT_MAX;
    assert(!battery_average(samples,ADC_SAMPLE_COUNT,&average));
    assert(!battery_average(samples,ADC_SAMPLE_COUNT-1,&average));
    assert(!battery_average(NULL,ADC_SAMPLE_COUNT,&average));
    assert(!battery_average(samples,ADC_SAMPLE_COUNT,NULL));
    puts("PASS calibration gate, sample filter, invalid inputs, interpolation, 0x08 payload and CRC");
}
