#pragma once
#include <stdbool.h>
#include <stdint.h>
enum { BRIDGE_MAP };
typedef struct {
    uint8_t buf[64], used;
    int64_t last_rc, last_lq, last_byte, low_since;
    bool linked, valid, armed, ready;
    unsigned us[4], ch[5], accepted, lq;
} Receiver;
void tick(Receiver *r, int64_t ms);
void feed(Receiver *r, uint8_t byte, int64_t ms);

// A false result requires flushing the UART backlog before the next batch.
bool batch(Receiver *r,const uint8_t *data,int count,int64_t prev,int64_t now);
