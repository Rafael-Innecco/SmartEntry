#ifndef PASSWORD_H
#define PASSWORD_H

#include <stdint.h>

// Returns the matching user ID, or -1 if no code matches.
int findCodeSlot(const uint8_t *digits);
void vDebugCodeTask(void *);

#endif
