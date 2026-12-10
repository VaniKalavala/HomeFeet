// AI calling for one builder (Sarvam voice agent). HomeFeet switches it on
// once the builder has paid, and adds the minutes they bought.
const mongoose = require('mongoose');

const aiCallSettingsSchema = new mongoose.Schema({
  builderUserId: { type: String, required: true, unique: true },
  enabled: { type: Boolean, default: false },      // switched on by HomeFeet admin
  enabledAt: { type: Date, default: null },        // only leads from then on are called
  paused: { type: Boolean, default: false },       // the builder can pause it
  defaultLanguage: { type: String, enum: ['Telugu', 'English', 'Hindi'], default: 'Telugu' },
  startHour: { type: Number, default: 10 },        // IST, calls only between these hours
  endHour: { type: Number, default: 19 },
  maxAttempts: { type: Number, default: 5 },
  retryPlan: { type: Number, default: 2 },         // 2 = 5-try plan (older settings are moved to it once)
  minutesBalance: { type: Number, default: 0 },    // bought minutes left
  minutesUsed: { type: Number, default: 0 },
  pricePerMinute: { type: Number, default: 0 },    // what HomeFeet charges (info)
  lastError: { type: String, default: '' },
  topUps: { type: [{ _id: false, at: Date, minutes: Number, amount: Number, by: String, note: String, paymentId: String }], default: [] }
}, { timestamps: true });

module.exports = mongoose.models.AiCallSettings || mongoose.model('AiCallSettings', aiCallSettingsSchema);
