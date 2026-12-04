#ifndef BUZZER_H
#define BUZZER_H

#include <stdint.h>

int initBuzzer(void);
void buzz(uint32_t frequency_hz, uint32_t duration_ms);

#endif
