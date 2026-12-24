// Alarm sounds. The same patterns drive the I2S amplifier (as samples) and a plain buzzer (as notes).
#pragma once

#include <cstddef>
#include <cstdint>

#include "nova_core.h"

namespace nova {

struct ToneStep {
  uint16_t startHz;  // 0 = silence
  uint16_t endHz;    // different from startHz = a sweep
  uint16_t ms;
  uint8_t flags;
};

enum : uint8_t { kToneDecay = 1, kToneHarmonic = 2 };

// One round of the pattern; callers repeat it for as long as the alarm rings.
const ToneStep* tonePattern(Tone tone, size_t& count);

class ToneGenerator {
 public:
  // volumePct is 0-100. rampSeconds > 0 makes the sound start quiet and grow to full volume.
  void start(Tone tone, int rampSeconds, int volumePct, bool loop, uint32_t sampleRate);
  // Fades out quickly instead of cutting off with a click.
  void stop();
  bool finished() const { return finished_; }
  // Writes `frames` mono samples. Once finished it writes silence.
  void render(int16_t* out, size_t frames);

 private:
  bool nextStep();

  const ToneStep* pattern_ = nullptr;
  size_t count_ = 0;
  size_t step_ = 0;
  uint32_t stepPos_ = 0, stepLen_ = 1;
  uint32_t phase_ = 0;
  float decay_ = 1.0f, decayFactor_ = 1.0f;
  uint32_t sampleRate_ = 22050;
  uint32_t elapsed_ = 0, rampSamples_ = 0;
  float volume_ = 0.0f;
  bool loop_ = false, finished_ = true, fading_ = false;
  uint32_t fadeLeft_ = 0, fadeTotal_ = 1;
};

// Quiet background noise (a soft rumble) for focus time. It is mixed on top of whatever else is playing.
class NoiseGenerator {
 public:
  // 0 fades it out, 1-100 fades it in to that loudness.
  void setLevel(int pct);
  // True while it makes sound, also while it fades out.
  bool active() const { return target_ > 0.0f || gain_ > 0.0f; }
  // Adds mono noise to the `frames` samples in io, without overflowing.
  void mixInto(int16_t* io, size_t frames, uint32_t sampleRate);

 private:
  float target_ = 0.0f, gain_ = 0.0f, brown_ = 0.0f;
  uint32_t rng_ = 12345u;
};

}  // namespace nova
