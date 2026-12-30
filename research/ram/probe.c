#include "elrs_link.h"
#include "gate.h"
extern int ets_printf(const char *, ...);
static volatile uint8_t window[32768];
volatile uint32_t probe_result;

void probe(void) {
    probe_result = 0;
    for (unsigned i = 0; i < sizeof window; ++i)
        window[i] = (uint8_t)(i ^ (i >> 8));
    bool ok = true;
    for (unsigned i = 0; i < sizeof window; ++i)
        if (window[i] != (uint8_t)(i ^ (i >> 8))) ok = false;
    const uint8_t synthetic[8] = {0,0,252,15,192,255,0,0};
    uint16_t us[ELRS_CHANNELS] = {0};
    elrs_channels(synthetic, 0, 2, false, us);
    Gate g = {0};
    Permit p = gate_step(&g, false, true, true, false);
    ok = ok && !p.esc && !p.servo[0] && !p.servo[1] && !p.servo[2]
        && us[0]==988 && us[1]==2012 && us[2]==988 && us[3]==2012;
    probe_result = ok ? 1 : 2;
    ets_printf("MQDR C6 RAM32K synthetic channels gate: %s\n", ok ? "PASS" : "FAIL");
}

#include <stddef.h>
void *memset(void *dest, int value, size_t n) {
    unsigned char *p = dest;
    while (n--) *p++ = (unsigned char)value;
    return dest;
}
