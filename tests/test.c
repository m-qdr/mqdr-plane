#include "gate.h"
#include <assert.h>
#include <stdio.h>
void app_main(void);

int main(void) {
    app_main();
    Gate g = {0};
    Permit p = gate_step(&g, true, true, true, false);
    assert(!p.esc && !p.servo[0] && !p.servo[1] && !p.servo[2]);
    assert(!gate_step(&g, true, true, true, true).esc);
    p = gate_step(&g, true, false, true, true);
    assert(!p.esc && p.servo[0] && p.servo[1] && p.servo[2]);
    assert(!gate_step(&g, true, true, false, true).esc);
    assert(!gate_step(&g, true, true, true, true).esc);
    assert(!gate_step(&g, true, false, true, true).esc);
    assert(gate_step(&g, true, true, true, true).esc);
    assert(gate_step(&g, true, true, false, true).esc);
    p = gate_step(&g, false, true, false, true);
    assert(!p.esc && !p.servo[0] && !p.servo[1] && !p.servo[2]);
    assert(!gate_step(&g, true, true, true, true).esc);
    assert(!gate_step(&g, true, false, true, true).esc);
    assert(gate_step(&g, true, true, true, true).esc);
    assert(!gate_step(&g, true, false, false, true).esc);
    puts("PASS: app_main and output permissions");
}
