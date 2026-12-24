// The partition and rollback calls ota.cpp makes, scripted by the test.
#pragma once

#include <cstdint>

typedef int esp_err_t;
#define ESP_OK 0

struct esp_partition_t {
  uint32_t size;
};

typedef enum { ESP_OTA_IMG_NEW, ESP_OTA_IMG_PENDING_VERIFY, ESP_OTA_IMG_VALID, ESP_OTA_IMG_INVALID } esp_ota_img_states_t;

const esp_partition_t* esp_ota_get_running_partition();
const esp_partition_t* esp_ota_get_next_update_partition(const esp_partition_t* start);
esp_err_t esp_ota_get_state_partition(const esp_partition_t* partition, esp_ota_img_states_t* state);
esp_err_t esp_ota_mark_app_valid_cancel_rollback();
