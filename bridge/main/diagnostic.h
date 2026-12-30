#pragma once
#include <stdbool.h>
#include <string.h>

// Owned solely by the status logger. Oversized lines rejected through LF.
typedef struct {
    char line[24];
    unsigned used;
    bool compact;
} Diagnostic;

static inline void diagnostic_byte(Diagnostic *d, char c) {
    if(c!='\n') {
        if(d->used<sizeof d->line) d->line[d->used++]=c;
        return;
    }
    const char prefix[]="MQDR/1 COMPACT ";
    if(d->used==sizeof prefix && !memcmp(d->line,prefix,sizeof prefix-1)) {
        char value=d->line[sizeof prefix-1];
        if(value=='0' || value=='1') d->compact=value=='1';
    }
    d->used=0;
}
