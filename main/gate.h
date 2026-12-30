#pragma once
#include <stdbool.h>

typedef struct {
    bool ready;
    bool armed;
} Gate;

typedef struct {
    bool servo[3];
    bool esc;
} Permit;

// Call on every tick, including UART silence. Zero-initialize before use.
// link_ok requires fresh verified data and a healthy RF link.
Permit gate_step(Gate *gate, bool link_ok, bool arm, bool low_throttle, bool configured);
