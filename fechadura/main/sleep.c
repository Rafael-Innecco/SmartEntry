#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_sleep.h"
#include "gpio.h"
#include "keyboard.h"
#include "hal/gpio_types.h"

#include "sleep.h"

#define TAG "sleep"

// Wake up on a timer this long after entering deep sleep
#define DEEP_SLEEP_TIMER_WAKEUP_US (5ULL * 1000 * 1000)

void setup_deep_sleep_wakeup(void) {
    const uint64_t wakeup_mask = (
        1ULL << KBD_R1_PIN |
        1ULL << KBD_R2_PIN |
        1ULL << KBD_R3_PIN |
        1ULL << KBD_R4_PIN
    );

    // setup row pins as pullup
    const gpio_config_t config = {
        .pin_bit_mask = wakeup_mask,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    ESP_ERROR_CHECK(gpio_config(&config));

    // Wake up when any row goes low. The row pads are held by the sleep driver
    // during deep sleep, so the pull ups are kept. The columns are driven low
    // in go_to_sleep(), so any keypress pulls its row low.
    ESP_LOGI(TAG, "Enabling keyboard wakeup");
    ESP_ERROR_CHECK(esp_sleep_enable_ext1_wakeup_io(wakeup_mask,
                                                    ESP_EXT1_WAKEUP_ANY_LOW));

    ESP_LOGI(TAG, "Enabling timer wakeup in %llu s",
             DEEP_SLEEP_TIMER_WAKEUP_US / 1000000ULL);
    ESP_ERROR_CHECK(esp_sleep_enable_timer_wakeup(DEEP_SLEEP_TIMER_WAKEUP_US));
}

void go_to_sleep() {
    ESP_LOGI(TAG, "GOING TO SLEEP");
    kbdPrepareForSleep();
    esp_deep_sleep_start();
}
