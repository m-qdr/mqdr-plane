#pragma once
#include <stdbool.h>
#include <stdint.h>

// Wi-Fi is permitted only after 30 seconds with no USB-host SOF.
// A USB reconnection immediately inhibits it, and restarts the delay.
enum { SERVICE_WIFI_DELAY_MS=30000, SERVICE_LED_HALF_MS=125 };
typedef struct { int64_t since; bool initialized,was_usb; } ServiceWifiGate;
static inline bool service_wifi_allowed(ServiceWifiGate *s,int64_t now,bool usb) {
    if(!s->initialized || usb || s->was_usb || now<s->since) {
        s->initialized=true; s->since=now;
    }
    s->was_usb=usb;
    return !usb && now-s->since>=SERVICE_WIFI_DELAY_MS;
}
static inline bool service_wifi_led(bool active,int64_t now) {
    return active && (now/SERVICE_LED_HALF_MS)%2==0;
}
