#include "nova_tone.h"

#include <cmath>

namespace nova {
namespace {

constexpr float kTwoPi = 6.28318530718f;
constexpr int kTableBits = 10;
constexpr int kTableSize = 1 << kTableBits;
constexpr float kMaxVolume = 0.6f;  // headroom so the amplifier does not clip
constexpr float kNoiseTopGain = 0.5f;  // the background noise at 100 percent, about 19 dB below full scale

const int16_t* sineTable() {
  static int16_t table[kTableSize];
  static bool ready = false;
  if (!ready) {
    for (int i = 0; i < kTableSize; i++) table[i] = static_cast<int16_t>(sinf(kTwoPi * i / kTableSize) * 32767.0f);
    ready = true;
  }
  return table;
}

// Notes: C6 1047, E6 1319, G6 1568, C7 2093.
const ToneStep kChime[] = {
    {1047, 1047, 220, kToneDecay | kToneHarmonic}, {1319, 1319, 220, kToneDecay | kToneHarmonic},
    {1568, 1568, 220, kToneDecay | kToneHarmonic}, {2093, 2093, 520, kToneDecay | kToneHarmonic},
    {0, 0, 1000, 0},
};
const ToneStep kBell[] = {
    {880, 880, 1600, kToneDecay | kToneHarmonic},
    {0, 0, 700, 0},
};
const ToneStep kPulse[] = {
    {1000, 1000, 140, 0}, {0, 0, 140, 0}, {1000, 1000, 140, 0}, {0, 0, 140, 0},
    {1000, 1000, 140, 0}, {0, 0, 900, 0},
};
const ToneStep kBirds[] = {
    {2300, 3300, 90, 0}, {0, 0, 50, 0}, {2300, 3300, 90, 0}, {0, 0, 50, 0},
    {1800, 2800, 130, 0}, {0, 0, 900, 0},
};
const ToneStep kClassic[] = {
    {1800, 1800, 100, 0}, {0, 0, 100, 0}, {1800, 1800, 100, 0}, {0, 0, 100, 0},
    {1800, 1800, 100, 0}, {0, 0, 100, 0}, {1800, 1800, 100, 0}, {0, 0, 700, 0},
};

// Short cues the Nova plays by itself. Each button has its own pitch.
const ToneStep kClickA[] = {{1300, 1300, 24, 0}};
const ToneStep kClickB[] = {{1700, 1700, 24, 0}};
const ToneStep kClickC[] = {{2200, 2200, 24, 0}};
const ToneStep kConfirm[] = {{1200, 1200, 45, 0}, {0, 0, 12, 0}, {1800, 1800, 70, kToneDecay}};
// G6 2093 is the top of the alarm chime, so these stay lower: G5 784, B5 988, D6 1175.
const ToneStep kPing[] = {
    {1568, 1568, 110, kToneDecay | kToneHarmonic},
    {2093, 2093, 300, kToneDecay | kToneHarmonic},
};
const ToneStep kReminder[] = {
    {784, 784, 170, kToneDecay | kToneHarmonic},
    {988, 988, 170, kToneDecay | kToneHarmonic},
    {1175, 1175, 420, kToneDecay | kToneHarmonic},
};

template <size_t N>
const ToneStep* use(const ToneStep (&steps)[N], size_t& count) {
  count = N;
  return steps;
}

}  // namespace

const ToneStep* tonePattern(Tone tone, size_t& count) {
  switch (tone) {
    case Tone::Bell: return use(kBell, count);
    case Tone::Pulse: return use(kPulse, count);
    case Tone::Birds: return use(kBirds, count);
    case Tone::Classic: return use(kClassic, count);
    case Tone::ClickA: return use(kClickA, count);
    case Tone::ClickB: return use(kClickB, count);
    case Tone::ClickC: return use(kClickC, count);
    case Tone::Confirm: return use(kConfirm, count);
    case Tone::Ping: return use(kPing, count);
    case Tone::Reminder: return use(kReminder, count);
    case Tone::Chime: break;
  }
  return use(kChime, count);
}

void ToneGenerator::start(Tone tone, int rampSeconds, int volumePct, bool loop, uint32_t sampleRate) {
  pattern_ = tonePattern(tone, count_);
  sampleRate_ = sampleRate;
  loop_ = loop;
  volume_ = kMaxVolume * (volumePct < 0 ? 0 : (volumePct > 100 ? 100 : volumePct)) / 100.0f;
  rampSamples_ = rampSeconds > 0 ? static_cast<uint32_t>(rampSeconds) * sampleRate : 0;
  elapsed_ = 0;
  phase_ = 0;
  step_ = 0;
  fading_ = false;
  finished_ = false;
  stepPos_ = 0;
  stepLen_ = static_cast<uint32_t>(pattern_[0].ms) * sampleRate_ / 1000;
  if (stepLen_ == 0) stepLen_ = 1;
  decay_ = 1.0f;
  decayFactor_ = powf(0.12f, 1.0f / static_cast<float>(stepLen_));
}

void ToneGenerator::stop() {
  if (finished_ || fading_) return;
  fading_ = true;
  fadeTotal_ = sampleRate_ * 15 / 1000;
  if (fadeTotal_ == 0) fadeTotal_ = 1;
  fadeLeft_ = fadeTotal_;
}

bool ToneGenerator::nextStep() {
  step_++;
  if (step_ >= count_) {
    if (!loop_) return false;
    step_ = 0;
  }
  stepPos_ = 0;
  stepLen_ = static_cast<uint32_t>(pattern_[step_].ms) * sampleRate_ / 1000;
  if (stepLen_ == 0) stepLen_ = 1;
  decay_ = 1.0f;
  decayFactor_ = powf(0.12f, 1.0f / static_cast<float>(stepLen_));
  return true;
}

void ToneGenerator::render(int16_t* out, size_t frames) {
  const int16_t* table = sineTable();
  const float attackSamples = 0.004f * static_cast<float>(sampleRate_);
  const float releaseSamples = 0.010f * static_cast<float>(sampleRate_);

  for (size_t i = 0; i < frames; i++) {
    if (finished_) {
      out[i] = 0;
      continue;
    }

    const ToneStep& s = pattern_[step_];
    float sample = 0.0f;
    if (s.startHz != 0) {
      const float t = static_cast<float>(stepPos_) / static_cast<float>(stepLen_);
      const float hz = static_cast<float>(s.startHz) + (static_cast<float>(s.endHz) - static_cast<float>(s.startHz)) * t;
      phase_ += static_cast<uint32_t>(hz * (4294967296.0f / static_cast<float>(sampleRate_)));

      float v = static_cast<float>(table[phase_ >> (32 - kTableBits)]) / 32767.0f;
      if (s.flags & kToneHarmonic) {
        v = (v + 0.4f * static_cast<float>(table[(phase_ * 2u) >> (32 - kTableBits)]) / 32767.0f) / 1.4f;
      }

      float env = 1.0f;
      const float attack = static_cast<float>(stepPos_) / attackSamples;
      if (attack < 1.0f) env = attack;
      const float release = static_cast<float>(stepLen_ - stepPos_) / releaseSamples;
      if (release < env) env = release;
      if (s.flags & kToneDecay) {
        env *= decay_;
        decay_ *= decayFactor_;
      }

      float gain = volume_;
      if (rampSamples_ > 0) {
        const float progress = elapsed_ >= rampSamples_ ? 1.0f : static_cast<float>(elapsed_) / static_cast<float>(rampSamples_);
        gain *= 0.12f + 0.88f * progress;
      }
      sample = v * env * gain;
    }

    if (fading_) {
      sample *= static_cast<float>(fadeLeft_) / static_cast<float>(fadeTotal_);
      if (fadeLeft_ == 0 || --fadeLeft_ == 0) finished_ = true;
    }

    out[i] = static_cast<int16_t>(sample * 32767.0f);
    elapsed_++;

    if (++stepPos_ >= stepLen_ && !finished_) {
      if (!nextStep()) finished_ = true;
    }
  }
}

void NoiseGenerator::setLevel(int pct) {
  const int clamped = pct < 0 ? 0 : (pct > 100 ? 100 : pct);
  target_ = kNoiseTopGain * static_cast<float>(clamped) / 100.0f;
}

void NoiseGenerator::mixInto(int16_t* io, size_t frames, uint32_t sampleRate) {
  const float smooth = 1.0f / (0.4f * static_cast<float>(sampleRate));  // about 0.4 s to follow a new level
  for (size_t i = 0; i < frames; i++) {
    gain_ += (target_ - gain_) * smooth;
    if (target_ == 0.0f && gain_ < 0.0002f) gain_ = 0.0f;  // fully faded out: stop here, no endless tail
    if (gain_ == 0.0f) continue;

    rng_ = rng_ * 1664525u + 1013904223u;
    const float white = static_cast<float>(static_cast<int32_t>(rng_) >> 8) / 8388608.0f;  // -1 to 1
    brown_ = (brown_ + 0.02f * white) / 1.02f;                                            // soft rumble: noise that is mostly low
    const float sample = (brown_ * 4.0f + white * 0.04f) * gain_;

    int mixed = io[i] + static_cast<int>(sample * 32767.0f);
    io[i] = static_cast<int16_t>(mixed > 32767 ? 32767 : (mixed < -32768 ? -32768 : mixed));
  }
}

}  // namespace nova
