#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_sleep.h"
#include "gpio.h"
#include "hal/gpio_types.h"
#include <unistd.h>

#include "sleep.h"
#include "keyboard.h"
#include "status_led.h"

#define TAG "sleep"

// Wake up on a timer this long after entering light sleep
#define LIGHT_SLEEP_TIMER_WAKEUP_US (5ULL * 1000 * 1000)

void setup_light_sleep_wakeup(void) {
    const uint64_t wakeup_mask = (1ULL << KBD_R1_PIN | 1ULL << KBD_R2_PIN |
                                  1ULL << KBD_R3_PIN | 1ULL << KBD_R4_PIN |
                                  1ULL << INTERNAL_BUTTON_PIN);

    // setup row pins as input with pullup enabled
    const gpio_config_t config = {
        .pin_bit_mask = wakeup_mask,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_LOW_LEVEL,
    };
    ESP_ERROR_CHECK(gpio_config(&config));

    // Enable GPIO low-level wakeup for light sleep on each keyboard row
    ESP_LOGI(TAG, "Enabling keyboard GPIO wakeup");
    ESP_ERROR_CHECK(gpio_wakeup_enable(KBD_R1_PIN, GPIO_INTR_LOW_LEVEL));
    ESP_ERROR_CHECK(gpio_wakeup_enable(KBD_R2_PIN, GPIO_INTR_LOW_LEVEL));
    ESP_ERROR_CHECK(gpio_wakeup_enable(KBD_R3_PIN, GPIO_INTR_LOW_LEVEL));
    ESP_ERROR_CHECK(gpio_wakeup_enable(KBD_R4_PIN, GPIO_INTR_LOW_LEVEL));
    ESP_ERROR_CHECK(gpio_wakeup_enable(INTERNAL_BUTTON_PIN, GPIO_INTR_LOW_LEVEL));
    ESP_ERROR_CHECK(esp_sleep_enable_gpio_wakeup());

    ESP_LOGI(TAG, "Enabling timer wakeup in %llu s",
             LIGHT_SLEEP_TIMER_WAKEUP_US / 1000000ULL);
    ESP_ERROR_CHECK(esp_sleep_enable_timer_wakeup(LIGHT_SLEEP_TIMER_WAKEUP_US));

    // ESP_LOGI(TAG, "Enabling USB wakeup");
    // ESP_ERROR_CHECK(esp_sleep_enable_usb_wakeup());
}

esp_err_t go_to_sleep(void) {
    ESP_LOGI(TAG, "GOING TO LIGHT SLEEP");
    status_led_set_sleep();
    fflush(stdout);
    fsync(fileno(stdout));
    vTaskDelay(pdMS_TO_TICKS(50));

    kbdPrepareForSleep();
    esp_err_t err = esp_light_sleep_start();
    kbdResumeAfterSleep();
    status_led_set_awake();

    // Allow peripheral clocks and USB-Serial-JTAG to settle after wake-up
    vTaskDelay(pdMS_TO_TICKS(50));
    ESP_LOGI(TAG, "WOKE UP FROM LIGHT SLEEP (err: %s)", esp_err_to_name(err));
    return err;
}
