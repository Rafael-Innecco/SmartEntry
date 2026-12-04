/*
 * SPDX-FileCopyrightText: 2010-2022 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: CC0-1.0
 */

#include "communication/protocol.h"
#include "esp_chip_info.h"
#include "esp_flash.h"
#include "esp_log.h"
#include "esp_system.h"
#include "freertos/FreeRTOS.h"
#include "freertos/idf_additions.h"
#include "freertos/projdefs.h"
#include "freertos/task.h"
#include "nvs_flash.h"
#include "portmacro.h"
#include "sdkconfig.h"

#include <inttypes.h>
#include <stdio.h>
#include <string.h>

#include "buzzer.h"
#include "communication/communication.h"
#include "communication/data_stream_server.h"
#include "communication/event_manager.h"
#include "communication/lock_controller.h"
#include "db.h"
#include "esp_sleep.h"
#include "keyboard.h"
#include "lock.h"
#include "password.h"
#include "sleep.h"
#include "totp/totp.h"

#define TAG "main"
#define TIMER_WAKEUP_CAUSE 16

#define DEFAULT_TTS 200

void app_main(void) {
    printf("Hello world - GPIOD!\n");

    /* Print chip information */
    esp_chip_info_t chip_info;
    uint32_t flash_size;
    esp_chip_info(&chip_info);
    printf("This is %s chip with %d CPU core(s), %s%s%s%s, ", CONFIG_IDF_TARGET,
           chip_info.cores,
           (chip_info.features & CHIP_FEATURE_WIFI_BGN) ? "WiFi/" : "",
           (chip_info.features & CHIP_FEATURE_BT) ? "BT" : "",
           (chip_info.features & CHIP_FEATURE_BLE) ? "BLE" : "",
           (chip_info.features & CHIP_FEATURE_IEEE802154)
               ? ", 802.15.4 (Zigbee/Thread)"
               : "");

    unsigned major_rev = chip_info.revision / 100;
    unsigned minor_rev = chip_info.revision % 100;
    printf("silicon revision v%d.%d, ", major_rev, minor_rev);
    if (esp_flash_get_size(NULL, &flash_size) != ESP_OK) {
        printf("Get flash size failed");
        return;
    }

    ESP_ERROR_CHECK(nvs_flash_init());

    printf("%" PRIu32 "MB %s flash\n", flash_size / (uint32_t)(1024 * 1024),
           (chip_info.features & CHIP_FEATURE_EMB_FLASH) ? "embedded"
                                                         : "external");

    printf("Minimum free heap size: %" PRIu32 " bytes\n",
           esp_get_minimum_free_heap_size());

    int wakeup_cause = esp_sleep_get_wakeup_causes();

    setup_deep_sleep_wakeup();

    printf("initializing kbd...\n");
    if (initializeKbdGpio()) {
        ESP_LOGE(TAG, "kbd intialization failed\n");
        return;
    }

    printf("initializing lock...\n");
    if (initLock()) {
        ESP_LOGE(TAG, "lock intialization failed\n");
        return;
    }

    printf("initializing buzzer...\n");
    if (initBuzzer()) {
        ESP_LOGE(TAG, "buzzer intialization failed\n");
        return;
    }

    esp_err_t err = initDb();
    ESP_ERROR_CHECK(err);

    TaskHandle_t xKeyboardHandle = NULL;
    BaseType_t xKeyboardReturned;
    xKeyboardReturned = xTaskCreate(vKeyboardTask, "KEYBOARD", 1000,
                                    (void *)NULL, 2, &xKeyboardHandle);

    TaskHandle_t xCommHandle = NULL;
    BaseType_t xCommReturned;
    xCommReturned = xTaskCreate(vCommTask, "Comm", 4096, NULL, 5, NULL);

    xCommReturned =
        xTaskCreate(vDebugCodeTask, "debugcode", 4096, NULL, 5, NULL);

    xTaskCreate(vInternalButtonTask, "INTERNAL_BUTTON", 1000, NULL, 2, NULL);

    uint8_t pass[TOTP_CODELEN];
    int i = 0;

    int ticks;
    int ticks_to_sleep = DEFAULT_TTS;
    int closeticks = 0;
    int ticks_to_close = 100;
    int last_lock_state = smart_entry_get_lock_state();

    ESP_LOGI(TAG, "Wake cause: %d", wakeup_cause);

    // wait for ~20 seconds
    for (ticks = 0;
         ticks < ticks_to_sleep || last_lock_state == SMART_ENTRY_DOOR_UNLOCKED;
         ticks++) {
        // for (;;) {
        vTaskDelay(100 / portTICK_PERIOD_MS);

        char c;
        int is_queue_empty = readKeyboardQueue(&c);

        if (getInternalButton()) {
            toggleDoor();
            buzz(880, 300);
            ticks = 0;
            ticks_to_sleep = DEFAULT_TTS;
        }

        if (checkCommKeepAwake()) {
            ESP_LOGI(TAG, "ZIGBEE EXTENSION");
            ticks = 0;
            ticks_to_sleep = DEFAULT_TTS;
        }

        if (smart_entry_get_lock_state() != last_lock_state) {
            closeticks = 0;
            last_lock_state = last_lock_state ? 0 : 1;
        } else {
            closeticks += 1;
        }

        if (closeticks >= ticks_to_close &&
            last_lock_state == SMART_ENTRY_DOOR_UNLOCKED) {
            closeticks = 0;
            closeDoor();
        }

        ESP_LOGI(TAG, "TTS LEFT = %d", ticks_to_sleep - ticks);

        if (is_queue_empty) {
            continue;
        } else if (('0' > c) || (c > '9')) {
            ticks = 0;
            ticks_to_sleep = DEFAULT_TTS;
            i = 0;
            if (c == '#') {
                closeDoor();
                buzz(880, 300);
            }
        } else {
            ticks = 0;
            ticks_to_sleep = DEFAULT_TTS;
            pass[i] = c - '0';
            printf("%d: read %d\n", i, pass[i]);

            i = (i + 1) % TOTP_CODELEN;

            if (i == 0) {
                int slot = findCodeSlot(pass);
                if (slot >= 0) {
                    openDoor();
                    buzz(880, 300);
                } else {
                    buzz(261, 600);
                }
                smart_entry_report_keypad_attempt(slot);
            }
        }
    }

    go_to_sleep();

    ESP_LOGI(TAG, "How did you get here? Restarting now.\n");
    fflush(stdout);
    esp_restart();
}
