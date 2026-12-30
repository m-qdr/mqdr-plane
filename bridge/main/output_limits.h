#pragma once
#include <stdbool.h>
#include <stdint.h>

typedef struct {
    bool scale;
    unsigned percent, edge[6];
} OutputLimits;

static inline bool decode_limits(const char *s, OutputLimits *out) {
    if (*s!='C' && *s!='S') return false;
    OutputLimits p={.scale=*s++=='S'};
    for (int i=0;i<7;i++) {
        unsigned v=0;
        for (int j=0;j<(i?4:3);j++) {
            if (*s<'0' || *s>'9') return false;
            v=v*10+(*s++-'0');
        }
        if (!i) {
            if (v>100) return false;
            p.percent=v;
        } else {
            if (i%2 ? (v<1000 || v>=1500) : (v<=1500 || v>2000)) return false;
            p.edge[i-1]=v;
        }
    }
    if (*s) return false;
    *out=p;
    return true;
}

// Applied once to a copy of the gated outputs. Never feed the result back into ARM.
static inline unsigned limit_us(const OutputLimits *p,bool ok,int i,unsigned us) {
    if (!ok) return i==3 ? 1000 : 1500;
    if (i==3) {
        unsigned cap=1000+10*p->percent;
        if (us<=1000) return 1000;
        if (p->scale) return 1000+(us-1000)*p->percent/100;
        return us>cap ? cap : us;
    }
    unsigned lo=p->edge[2*i],hi=p->edge[2*i+1];
    return us<lo ? lo : (us>hi ? hi : us);
}
unsigned profile_us(int i,unsigned us);
int limits_status(char *line,const char *role,const char *token);

// Separate neutral settings; default 1500 preserves the original L1 mapping.
typedef struct { unsigned center[3]; } ServoTrim;
static inline bool decode_trim(const char *s,ServoTrim *out) {
    ServoTrim t={0};
    for(int i=0;i<3;i++) {
        unsigned v=0;
        for(int j=0;j<4;j++){if(*s<'0'||*s>'9')return false;v=v*10+(*s++-'0');}
        if(v<1300||v>1700)return false;
        t.center[i]=v;
    }
    if(*s)return false;
    *out=t;return true;
}
static inline bool trim_fits(const ServoTrim *t,const OutputLimits *p) {
    for(int i=0;i<3;i++)if(t->center[i]<=p->edge[2*i]||t->center[i]>=p->edge[2*i+1])return false;
    return true;
}
static inline unsigned trim_us(const ServoTrim *t,int i,unsigned us){
    if(i<0||i>2||us<=1000||us>=2000)return us;
    int n=(int)us, weight=n<=1500?n-1000:2000-n;
    return (unsigned)(n+((int)t->center[i]-1500)*weight/500);
}
int trim_status(char *line,const char *role,const char *token);
