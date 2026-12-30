// Host-only L1 fixture. Reuse the bridge test's fake NVS and profile.c in
// one translation unit. Its renamed test entry point is never called.
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wreturn-type"
#define main unused_profile_tests
#include "../bridge/test_profile.c"
#undef main
#pragma GCC diagnostic pop
#include "service_gate.h"

// Private stdin/stdout test harness. No serial, network or actuator APIs.
int main(void) {
    ServiceWifiGate gate = {0};
    char request[96], token[9] = "00000000", line[64];
    uint32_t generation = 0;
    bool service = false, usb = true, wifi = false;
    int64_t now = 0;
    profile_init();
    while (fgets(request, sizeof request, stdin)) {
        request[strcspn(request, "\n")] = 0;
        const char *reply = "INVALID";
        bool rotate = false;
        int64_t next;
        if (!strcmp(request, "Main") || !strcmp(request, "Service")) {
            service = !strcmp(request, "Service");
            gate = (ServiceWifiGate){0};
            // Discard the RAM copy before reloading the committed NVS record.
            encoded[0] = pending[0] = 0;
            has_limits = limits_ok = false;
            profile_init();
            rotate = true;
            reply = "OK";
        } else if (!strcmp(request, "plug") || !strcmp(request, "unplug")) {
            bool connected = !strcmp(request, "plug");
            rotate = usb != connected;
            usb = connected;
            reply = "OK";
        } else if (sscanf(request, "time %" SCNd64, &next) == 1 && next >= now) {
            now = next;
            reply = "OK";
        } else if (!strcmp(request, "fail")) {
            fail = true;
            reply = "OK";
        } else if (!strncmp(request, "usb ", 4) || !strncmp(request, "wifi ", 5)) {
            bool serial = request[0] == 'u';
            char *payload = request + (serial ? 4 : 5);
            if (!(serial ? usb : wifi)) reply = "OFFLINE";
            else if (!strcmp(payload, "read")) {
                int n = limits_status(line, service ? "S" : "R", token);
                assert(n > 0 && n < 64);
                line[n-1] = 0;
                reply = line;
            } else if (!service) reply = "READ_ONLY";
            else if (strlen(payload) < 64 && parse_limits(payload, token)) {
                reply = save_limits(payload+16) ? "SAVED" : "COMMIT_FAILED";
                fail = false;
                rotate = true;
            }
        }
        wifi = service && service_wifi_allowed(&gate, now, usb);
        if (rotate) {
            ++generation;
            snprintf(token, sizeof token, "%08" PRIx32, service ? generation : (uint32_t)0);
        }
        puts(reply);
        fflush(stdout);
    }
    return ferror(stdin) ? 1 : 0;
}
