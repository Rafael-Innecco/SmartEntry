#ifndef SLEEP_H
#define SLEEP_H

#include "esp_err.h"

void setup_light_sleep_wakeup(void);
esp_err_t go_to_sleep(void);

#endif
