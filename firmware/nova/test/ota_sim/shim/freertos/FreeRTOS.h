// A task "runs" to the end inside xTaskCreatePinnedToCore, so the host test is deterministic.
#pragma once

#include <cstdint>

typedef void* SemaphoreHandle_t;
typedef int BaseType_t;
#define pdPASS 1
#define portMAX_DELAY 0xffffffffu

extern bool g_taskStarts;  // false: xTaskCreatePinnedToCore fails

inline BaseType_t xTaskCreatePinnedToCore(void (*entry)(void*), const char*, uint32_t, void* argument, unsigned, void**,
                                          BaseType_t) {
  if (!g_taskStarts) return 0;
  entry(argument);
  return pdPASS;
}
inline void vTaskDelete(void*) {}
