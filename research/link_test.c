#include "elrs_link.h"
#include <assert.h>
#include <stdio.h>
int main(void) {
    const uint8_t uid[4] = {1,2,3,4};
    uint8_t hops[ELRS_HOPS];
    elrs_hop_sequence(uid, hops);
    for (unsigned i=0; i<ELRS_HOPS; i+=80) {
        bool seen[80]={0};
        assert(hops[i]==ELRS_SYNC_CHANNEL);
        for (unsigned j=0; j<80; j++) {
            unsigned n=hops[i+j];
            assert(n<80 && !seen[n]);
            seen[n]=true;
        }
    }
    uint16_t us[ELRS_CHANNELS]={0};
    const uint8_t data[8]={0,0,252,15,192,255,0,0};
    elrs_channels(data,0,2,false,us);
    assert(us[0]==988 && us[1]==2012 && us[2]==988 && us[3]==2012);
    puts("PASS: upstream hop permutations and synthetic four-channel unpacking");
}
