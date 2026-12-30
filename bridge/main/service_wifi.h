#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
typedef struct { char text[64]; int64_t at; } ServiceWifiCommand;
// Provision a per-device WPA2 key while ADC and Wi-Fi are still disabled.
bool service_wifi_prepare(void);
int service_wifi_key_line(char *out,size_t cap);
bool service_wifi_start(void);
void service_wifi_stop(void);
void service_wifi_publish(const char *text);
bool service_wifi_receive(ServiceWifiCommand *command);
