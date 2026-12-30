#pragma once
#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>
typedef struct { int adc_low,pack_low,adc_high,pack_high; } Calibration;
enum { ADC_SAMPLE_COUNT=16, ADC_MIN_MV=1000, ADC_MAX_MV=1900, ADC_MAX_SPREAD_MV=60 };
bool battery_average(const int *samples, size_t count, int *average_mv);
bool calibrated(Calibration c);
Calibration calibration_default(void);
bool calibration_profile_valid(Calibration c,unsigned mask);
bool calibration_estimate(Calibration c,unsigned mask,int adc_mv,unsigned *pack_mv);
bool voltage(Calibration c,int adc_mv,unsigned *pack_mv);
bool battery_frame(unsigned mv,uint8_t out[12]);
void battery_start(void);
