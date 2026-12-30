#include "gate.h"

// Inert bench entry point. No pin configuration or motor commands.
void app_main(void) {
    Gate gate = {0};
    (void)gate_step(&gate, 0, false, false, false);
}
