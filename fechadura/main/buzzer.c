#include <pthread.h>

#include "driver/gpio.h"
#include "driver/ledc.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"

#include "buzzer.h"
#include "gpio.h"

#define TAG "buzzer"

#define BUZZER_LEDC_MODE LEDC_LOW_SPEED_MODE
#define BUZZER_LEDC_TIMER LEDC_TIMER_0
#define BUZZER_LEDC_CHANNEL LEDC_CHANNEL_0
#define BUZZER_DUTY_RESOLUTION LEDC_TIMER_10_BIT
#define BUZZER_HALF_DUTY (1 << (BUZZER_DUTY_RESOLUTION - 1))
#define BUZZER_INITIAL_FREQUENCY_HZ 1000

static pthread_once_t buzzer_once = PTHREAD_ONCE_INIT;
static SemaphoreHandle_t buzzer_mutex;
static esp_timer_handle_t buzzer_stop_timer;

static void set_duty(uint32_t duty) {
    ledc_set_duty(BUZZER_LEDC_MODE, BUZZER_LEDC_CHANNEL, duty);
    ledc_update_duty(BUZZER_LEDC_MODE, BUZZER_LEDC_CHANNEL);
}

static void stop_buzzer_callback(void *arg) {
    xSemaphoreTake(buzzer_mutex, portMAX_DELAY);
    bool rescheduled_by_newer_buzz = esp_timer_is_active(buzzer_stop_timer);
    if (!rescheduled_by_newer_buzz) {
        set_duty(0);
    }
    ESP_LOGI(TAG, "killed buzzwer");
    xSemaphoreGive(buzzer_mutex);
}

static void initialize_buzzer(void) {
    buzzer_mutex = xSemaphoreCreateMutex();

    ledc_timer_config_t timer_config = {
        .speed_mode = BUZZER_LEDC_MODE,
        .timer_num = BUZZER_LEDC_TIMER,
        .duty_resolution = BUZZER_DUTY_RESOLUTION,
        .freq_hz = BUZZER_INITIAL_FREQUENCY_HZ,
        .clk_cfg = LEDC_AUTO_CLK,
    };
    ESP_ERROR_CHECK(ledc_timer_config(&timer_config));

    ledc_channel_config_t channel_config = {
        .gpio_num = BUZZER_PIN,
        .speed_mode = BUZZER_LEDC_MODE,
        .channel = BUZZER_LEDC_CHANNEL,
        .timer_sel = BUZZER_LEDC_TIMER,
        .intr_type = LEDC_INTR_DISABLE,
        .duty = 0,
        .hpoint = 0,
    };
    ESP_ERROR_CHECK(ledc_channel_config(&channel_config));

    esp_timer_create_args_t stop_timer_args = {
        .callback = stop_buzzer_callback,
        .dispatch_method = ESP_TIMER_TASK,
        .name = "buzzer_stop",
    };
    ESP_ERROR_CHECK(esp_timer_create(&stop_timer_args, &buzzer_stop_timer));
}

void buzz(uint32_t frequency_hz, uint32_t duration_ms) {
    pthread_once(&buzzer_once, initialize_buzzer);

    xSemaphoreTake(buzzer_mutex, portMAX_DELAY);
    esp_timer_stop(buzzer_stop_timer);

    bool silent = frequency_hz == 0 || duration_ms == 0;
    if (!silent && ledc_set_freq(BUZZER_LEDC_MODE, BUZZER_LEDC_TIMER,
                                 frequency_hz) != ESP_OK) {
        ESP_LOGE(TAG, "unsupported frequency %lu Hz", frequency_hz);
        silent = true;
    }

    if (silent) {
        set_duty(0);
    } else {
        set_duty(BUZZER_HALF_DUTY);
        esp_timer_start_once(buzzer_stop_timer,
                             (uint64_t)duration_ms * 1000);
    }
    xSemaphoreGive(buzzer_mutex);
}
