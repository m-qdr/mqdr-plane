// Synthetic storage and readings, never linked into firmware.
#include <assert.h>
#include <string.h>
#include "profile.h"
#define MQDR_SERVICE 1
#define PROFILE_HOST_TEST 1
typedef int esp_err_t;
typedef int nvs_handle_t;
enum { ESP_OK, ESP_ERR_NVS_NOT_FOUND, NVS_READONLY, NVS_READWRITE };
static char stored[64],pending[64];
static char saved_limits[64],saved_trim[64];
static bool fail,pending_limits,pending_trim;
static int read_error;
static const char *override_record;
static int nvs_flash_init(void) { return 0; }
static int nvs_open(const char *name,int mode,int *h) {
    assert(!strcmp(name,"mqdr")); *h=mode; return 0;
}
static void nvs_close(int h) { (void)h; }
static int nvs_set_str(int h,const char *key,const char *s) {
    pending_limits=!strcmp(key,"limits");pending_trim=!strcmp(key,"trim");
    assert(h==NVS_READWRITE && (pending_limits || pending_trim || !strcmp(key,"voltage")));
    strcpy(pending,s); return 0;
}
static int nvs_commit(int h) {
    assert(h==NVS_READWRITE);
    if(fail) return -1;
    strcpy(pending_limits?saved_limits:pending_trim?saved_trim:stored,pending); return 0;
}
static int nvs_get_str(int h,const char *key,char *s,size_t *n) {
    if(!strcmp(key,"trim")) {
        if(!*saved_trim)return ESP_ERR_NVS_NOT_FOUND;
        assert(h==NVS_READONLY && strlen(saved_trim)<*n);strcpy(s,saved_trim);*n=strlen(s)+1;return 0;
    }
    if (!strcmp(key,"limits")) {
        if (!*saved_limits) return ESP_ERR_NVS_NOT_FOUND;
        assert(h==NVS_READONLY && strlen(saved_limits)<*n);
        strcpy(s,saved_limits); *n=strlen(s)+1; return 0;
    }
    assert(h==NVS_READONLY && !strcmp(key,"voltage"));
    if(read_error) return read_error;
    const char *value=override_record ? override_record : stored;
    if(!*value) return ESP_ERR_NVS_NOT_FOUND;
    assert(strlen(value)<*n);
    strcpy(s,value); *n=strlen(s)+1; return 0;
}
static const struct {char version[32];} descriptor={"1.0.0-service-bench"};
#define esp_app_get_description() (&descriptor)
#include "profile.c"
int main(void) {
    char fw[64];
    int size=firmware_status(fw,"S","0123abcd");
    assert(size>0 && size<64 && fw[size-1]=='\n');
    fw[size-1]=0;
    assert(unpack(fw) && !strcmp(fw,"FW1 S 0123abcd 1.0.0-service-bench"));
    assert(checksum("123456789")==0xcbf43926);
    char b[64]="V7/1 SET abcdef01 1400,9800,1800,12600";
    int n=seal(b,strlen(b));
    b[n-1]=0;
    Calibration c;
    char copy[64];
    assert(!parse_write(strcpy(copy,b),"12345678",&c));
    assert(parse_write(strcpy(copy,b),"abcdef01",&c));
    b[20]^=1;
    assert(!parse_write(b,"abcdef01",&c));
    profile_init();
    assert(healthy && !calibrated(current));
    assert(!service_adc_line(b,"abcdef01",(UsbAdc){1500,100},350));
    assert(!service_adc_line(b,"abcdef01",(UsbAdc){1500,100},99));
    n=service_adc_line(b,"abcdef01",(UsbAdc){1500,100},349);
    assert(n>0 && n<64);
    b[n-1]=0;
    assert(unpack(b) && !strcmp(b,"ADC/1 S abcdef01 1500"));
    n=service_adc_line(b,"abcdef01",(UsbAdc){1901,100},120);
    assert(n>0 && n<64);
    b[n-1]=0;
    assert(unpack(b) && !strcmp(b,"ADC/1 S abcdef01 NA"));
    puts("PASS Service USB ADC freshness, bounds, token and CRC");
    assert(save((Calibration){0},true));
    profile_init();
    assert(healthy && enabled && nominal(current));
    assert(save(c,false));
    current=(Calibration){0};
    profile_init();
    assert(healthy && current.pack_high==12600);
    Calibration active;
    uint8_t frame[12];
    assert(!profile_tx(&active));
    assert(save(c,true));
    profile_init();
    assert(profile_tx(&active));
    assert(!has_limits && profile_us(3,1750)==1750);
    const char *scale="S075110020001000200010001800";
    char cmd[64];
    int length=seal(cmd,snprintf(cmd,sizeof cmd,"L1 SET abcdef01 %s",scale));
    assert(length>0 && length<64);
    cmd[length-1]=0;
    assert(!parse_limits(strcpy(copy,cmd),"12345678"));
    assert(parse_limits(strcpy(copy,cmd),"abcdef01"));
    assert(save_limits(copy+16));
    profile_init();
    assert(profile_tx(&active) && active.pack_high==12600);
    assert(has_limits && profile_us(3,1500)==1375 && profile_us(3,1000)==1000);
    assert(profile_us(0,1000)==1100 && profile_us(2,2000)==1800);
    assert(profile_us(1,1500)==1500);
    assert(!save_limits("S101110020001000200010001800"));
    assert(!save_limits("S075150020001000200010001800"));
    assert(!save_limits("S075110020001000200010001800x"));
    assert(save_limits("C050110020001000200010001800"));
    profile_init();
    assert(profile_us(3,1500)==1500 && profile_us(3,2000)==1500);
    fail=true;
    assert(!save_limits(scale));
    fail=false;
    profile_init();
    assert(profile_us(3,2000)==1500);
    saved_limits[5]^=1;
    profile_init();
    assert(!limits_ok && profile_us(3,2000)==1000 && profile_us(0,1000)==1500);
    assert(save_limits("C000100020001000200010002000"));
    profile_init();
    assert(profile_us(3,2000)==1000 && profile_tx(&active));
    puts("PASS L1 restart, clip, scale, neutral, damaged NVS, failed commit, independent voltage");
    assert(trim_ok&&!has_trim&&profile_us(0,1500)==1500);
    length=seal(cmd,snprintf(cmd,sizeof cmd,"T1 SET abcdef01 152014701550"));cmd[length-1]=0;
    assert(!parse_trim_write(strcpy(copy,cmd),"12345678"));assert(parse_trim_write(strcpy(copy,cmd),"abcdef01"));
    assert(save_trim(copy+16));profile_init();assert(trim_ok&&has_trim);
    assert(profile_us(0,1500)==1520&&profile_us(1,1500)==1470&&profile_us(2,1500)==1550);
    assert(profile_us(0,1000)==1000&&profile_us(0,2000)==2000&&profile_us(3,2000)==1000);
    assert(!save_trim("129915001500")&&!save_trim("150017011500"));
    assert(!save_limits("C000100015101000200010002000"));
    fail=true;assert(!save_trim("150015001500"));fail=false;profile_init();assert(profile_us(0,1500)==1520);
    saved_trim[5]^=1;profile_init();assert(!trim_ok&&profile_us(0,1500)==1500);
    assert(save_trim("150015001500"));profile_init();assert(trim_ok&&profile_us(0,1500)==1500);
    puts("PASS T1 trim persistence, center mapping, limits, corrupt/failed write and motor independence");

    assert(battery_allowed(true,active,1500,170,frame));
    assert(frame[2]==8 && frame[4]==105);
    assert(!battery_allowed(false,active,1500,170,frame));
    assert(!battery_allowed(true,active,1500,250,frame));
    assert(!battery_allowed(true,active,0,170,frame));
    assert(!battery_allowed(true,active,1801,170,frame));
    assert(battery_allowed(true,(Calibration){0},1500,170,frame));
    assert(frame[4]==105);
    assert(!battery_allowed(true,(Calibration){0},1000,170,frame));
    assert(!battery_allowed(true,(Calibration){0},1900,170,frame));
    assert(!battery_allowed(true,(Calibration){.adc_low=3},1500,170,frame));
    assert(battery_allowed(true,(Calibration){1400,9800,1800,12500},1800,170,frame));
    assert(frame[4]==125);
    stored[3]='1';
    profile_init();
    assert(!healthy && !profile_tx(&active));
    stored[3]='2';
    profile_init();
    assert(save(c,false));
    profile_init();
    assert(!profile_tx(&active));
    fail=true;
    c.pack_high=12500;
    assert(!save(c,false));
    profile_init();
    assert(healthy && current.pack_high==12600);
    stored[7]^=1;
    profile_init();
    assert(!healthy);
    // Independent V8 points, legacy migration and persisted mask.
    fail=false;stored[0]=0;profile_init();assert(healthy&&cal_mask==0&&!modern_cal);
    Calibration d=effective_points();assert(d.adc_low==1300&&d.pack_low==9000&&d.adc_high==1800&&d.pack_high==12600);
    assert(calibration_profile_valid(d,0));
    assert(profile_calibration_mask()==0&&battery_allowed_estimate(d,0,1200,170,frame));
    assert(!battery_allowed_estimate(d,0,1900,170,frame));
    assert(capture_point("1 1800 12600",(UsbAdc){1800,100},200));
    profile_init();assert(healthy&&cal_mask==2&&current.adc_low==1300&&current.pack_low==9000);
    stored[0]=0;profile_init();assert(healthy&&cal_mask==0);
    n=calibration_status(b,"S","abcdef01");b[n-1]=0;assert(unpack(b)&&!strcmp(b,"V8 S abcdef01 0 1300,9000,1800,12600"));
    assert(!capture_point("0 1400 9800",(UsbAdc){1401,100},200));
    assert(!capture_point("0 1400 9800",(UsbAdc){1400,100},1101));
    assert(!capture_point("0 1800 12600",(UsbAdc){1800,100},200));
    assert(!capture_point("1 1800 13244",(UsbAdc){1800,100},200));
    assert(capture_point("0 1400 9800",(UsbAdc){1400,100},200));
    profile_init();assert(healthy&&modern_cal&&cal_mask==1&&current.pack_low==9800&&current.pack_high==12600&&!enabled);
    assert(capture_point("1 1800 12600",(UsbAdc){1800,100},200));
    profile_init();assert(healthy&&cal_mask==3&&current.pack_high==12600&&current.pack_low==9800);
    assert(save_calibration(current,cal_mask,true));profile_init();assert(profile_tx(&active)&&active.pack_high==12600);
    fail=true;
    assert(!capture_point("0 1400 9790",(UsbAdc){1400,100},200));
    assert(!healthy && !profile_tx(&active) && current.pack_low==9800 && cal_mask==3);
    fail=false;
    assert(!capture_point("1 1800 12500",(UsbAdc){1800,100},200));
    profile_init();
    assert(healthy && cal_mask==3 && enabled && current.pack_low==9800 && current.pack_high==12600);
    assert(save((Calibration){1400,9800,1800,12600},false));profile_init();assert(healthy&&cal_mask==3&&!modern_cal);
    for(int high_first=0;high_first<2;high_first++) {
        stored[0]=0;profile_init();
        if(high_first) assert(capture_point("1 1800 12240",(UsbAdc){1800,100},200));
        else assert(capture_point("0 1300 8840",(UsbAdc){1300,100},200));
        profile_init();
        assert(healthy && !enabled && profile_calibration_mask()==(high_first?2u:1u));
        assert(current.pack_low==(high_first?9000:8840) && current.pack_high==(high_first?12240:12600));
        assert(save_calibration(current,cal_mask,true) && profile_tx(&active));
        assert(battery_allowed_estimate(active,cal_mask,1500,170,frame) && frame[4]==102);
        assert(!battery_allowed_estimate(active,cal_mask,1500,250,frame));
        assert(!battery_allowed_estimate(active,cal_mask,1000,170,frame));
        if(high_first) assert(capture_point("0 1300 8840",(UsbAdc){1300,100},200));
        else assert(capture_point("1 1800 12240",(UsbAdc){1800,100},200));
        profile_init();
        assert(healthy && !enabled && cal_mask==3 && current.pack_low==8840 && current.pack_high==12240);
        assert(!capture_point("1 1800 12600",(UsbAdc){1800,100},200));
        assert(healthy && current.pack_high==12240);
    }
    // Successful commit followed by I/O failure, missing key or stale but CRC-valid readback.
    for(int mode=0;mode<3;mode++) {
        char before[64];strcpy(before,stored);
        int prior=current.pack_low;
        read_error=mode==0 ? -1 : mode==1 ? ESP_ERR_NVS_NOT_FOUND : 0;
        override_record=mode==2 ? before : NULL;
        assert(!capture_point("0 1300 8850",(UsbAdc){1300,100},200));
        assert(strcmp(stored,before) && !healthy && !profile_tx(&active));
        assert(current.pack_low==prior && current.pack_high==12240 && cal_mask==3);
        n=calibration_status(b,"S","abcdef01");b[n-1]=0;
        assert(unpack(b) && !strcmp(b,"V8 S abcdef01 BAD"));
        read_error=0;override_record=NULL;
        strcpy(before,stored);
        assert(!capture_point("1 1800 12250",(UsbAdc){1800,100},200));
        assert(!save((Calibration){0},true) && !strcmp(before,stored));
        profile_init();
        assert(healthy && cal_mask==3 && current.pack_low==8850 && current.pack_high==12240);
        assert(capture_point("0 1300 8840",(UsbAdc){1300,100},200));
    }
    puts("PASS V8 independent order, readback failure, blocked writes and recovery");
    puts("PASS V8 default anchors, independent capture, range, sample freshness, persistence and legacy migration");
    assert(!parse_points("1400,9800,1400,12600",&c));
    assert(!parse_points("1400,9800,1800,12600x",&c));
    puts("PASS V7/1 checksum, token, restart, failed commit, damaged record");
}
