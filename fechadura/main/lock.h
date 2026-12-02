#ifndef LOCK_H

#define LOCK_H

void openDoor(void);
void closeDoor(void);
int initLock(void);
void vInternalButtonTask(void *pvParameters);
int getInternalButton(void);
void toggleDoor(void);

#endif
