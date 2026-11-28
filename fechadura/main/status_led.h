#ifndef STATUS_LED_H
#define STATUS_LED_H

#include "esp_err.h"

esp_err_t status_led_init(void);
void status_led_set_awake(void);
void status_led_set_sleep(void);

#endif // STATUS_LED_H
