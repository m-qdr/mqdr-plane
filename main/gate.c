#include "gate.h"

Permit gate_step(Gate *g, bool link_ok, bool arm, bool low_throttle, bool configured) {
    if (!configured || !link_ok) {
        *g = (Gate){0};
        return (Permit){0};
    }
    if (!arm) {
        g->armed = false;
        g->ready = low_throttle;
    } else {
        if (g->ready && low_throttle) g->armed = true;
        g->ready = false;
    }
    return (Permit){{true, true, true}, g->armed};
}
