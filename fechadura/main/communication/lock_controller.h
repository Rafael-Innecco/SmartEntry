#ifndef SMART_ENTRY_LOCK_CONTROLLER_H
#define SMART_ENTRY_LOCK_CONTROLLER_H

#include "protocol.h"
#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/**
 * @brief Initialize lock controller state.
 */
void smart_entry_lock_init(void);

/**
 * @brief Get the current physical lock state.
 *
 * @return 0 for unlocked, 1 for locked.
 */
uint8_t smart_entry_get_lock_state(void);

void smart_entry_set_lock_state(uint8_t locked); 

/**
 * @brief Perform remote unlock operation (from Opcode 4 unlock).
 *
 * Triggers physical mechanism and updates state.
 *
 * @return true if unlock initiated successfully, false on mechanism failure.
 */
bool smart_entry_perform_unlock(void);

bool smart_entry_perform_lock(void);

#ifdef __cplusplus
}
#endif

#endif /* SMART_ENTRY_LOCK_CONTROLLER_H */
