// models/OTP.js
const mongoose = require('mongoose');

const otpSchema = new mongoose.Schema({
  phone: {
    type: String,
    required: true
  },
  otp: {
    type: String,
    required: true
  },
  expiresAt: {
    type: Date,
    required: true,
    default: Date.now
  },
  verified: {
    type: Boolean,
    default: false
  },
  // Wrong codes tried; after 5 the code is thrown away.
  attempts: {
    type: Number,
    default: 0
  }
});

// Index for automatic cleanup
otpSchema.index({ "expiresAt": 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('OTP', otpSchema);