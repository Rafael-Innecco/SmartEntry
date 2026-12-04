#include "lock_controller.h"
#include "../lock.h"
#include "../totp/totp.h"
#include "esp_log.h"
#include "event_manager.h"
#include "storage.h"
#include "time_sync.h"
#include <stdatomic.h>
#include <string.h>

static const char *TAG = "SE_LOCK_CTRL";
static atomic_uchar s_lock_state = SMART_ENTRY_DOOR_LOCKED;

void smart_entry_lock_init(void) {
    smart_entry_set_lock_state(SMART_ENTRY_DOOR_LOCKED);
    ESP_LOGI(TAG, "Lock controller initialized (state: LOCKED)");
}

uint8_t smart_entry_get_lock_state(void) { return atomic_load(&s_lock_state); }

void smart_entry_set_lock_state(uint8_t locked) {
    atomic_store(&s_lock_state, locked);
    smart_entry_report_local_lock_state();
}

bool smart_entry_perform_unlock(void) {
    ESP_LOGI(TAG, "Actuating physical unlock mechanism...");
    openDoor();

    /* Notify coordinator of status change */
    smart_entry_send_status_event(smart_entry_get_lock_state());

    return true;
}

bool smart_entry_perform_lock(void) {
    ESP_LOGI(TAG, "Actuating physical lock mechanism...");
    closeDoor();

    /* Notify coordinator of status change */
    smart_entry_send_status_event(smart_entry_get_lock_state());

    return true;
}
