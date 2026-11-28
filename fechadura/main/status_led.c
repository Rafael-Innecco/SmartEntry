#include "status_led.h"
#include "esp_log.h"
#include "gpio.h"
#include "led_strip.h"
#include "led_strip_types.h"

static const char *TAG = "status_led";
static led_strip_handle_t s_led_strip = NULL;

esp_err_t status_led_init(void) {
    led_strip_config_t strip_config = {
        .strip_gpio_num = RGB_LED_PIN,
        .max_leds = 1,
        .led_model = LED_MODEL_WS2812,
        .led_pixel_format = LED_PIXEL_FORMAT_GRB,
        .flags = {
            .invert_out = false,
        }
    };

    led_strip_rmt_config_t rmt_config = {
        .clk_src = RMT_CLK_SRC_DEFAULT,
        .resolution_hz = 10 * 1000 * 1000, // 10MHz
        .flags = {
            .with_dma = false,
        }
    };

    esp_err_t err = led_strip_new_rmt_device(&strip_config, &rmt_config, &s_led_strip);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "Failed to initialize LED strip on GPIO %d: %s", RGB_LED_PIN, esp_err_to_name(err));
        return err;
    }

    ESP_LOGI(TAG, "Initialized RGB LED on GPIO %d", RGB_LED_PIN);
    status_led_set_awake();
    return ESP_OK;
}

void status_led_set_awake(void) {
    if (s_led_strip) {
        // Soft blue/cyan indicating awake
        led_strip_set_pixel(s_led_strip, 0, 0, 16, 32);
        led_strip_refresh(s_led_strip);
    }
}

void status_led_set_sleep(void) {
    if (s_led_strip) {
        // Clear (turn off) before entering sleep
        led_strip_clear(s_led_strip);
    }
}
