#include "lora_rx.h"
#include <assert.h>
#include <stdio.h>
#include <stdalign.h>
int main(void) {
    alignas(16) static uint8_t scratch[32768];
    int8_t noise[16384];
    uint32_t state=42;
    for(unsigned j=0;j<sizeof(noise);j++) {
        state=state*1664525u+1013904223u;
        noise[j]=(int)(state>>26)-32;
    }
    unsigned n=lora_rx_scratch(6);
    assert(n && n<=sizeof(scratch));
    lora_packet_t packet;
    unsigned hits=lora_rx_decode(noise,8192,6,&packet,1,scratch);
    printf("Host SF6 noise: scratch=%u candidates=%u\n",n,hits);
    assert(hits==0);
}
