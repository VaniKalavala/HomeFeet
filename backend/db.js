const mongoose = require('mongoose');

// The connection string (with the password) comes from the environment:
// MONGODB_URI on Render / AWS, or backend/.env locally. Never in the code.
const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
if (!uri) {
  console.error('❌ MONGODB_URI is not set. Add it to the server environment (or backend/.env).');
} else {
  mongoose.connect(uri)
    .then(() => console.log("✅ MongoDB connected"))
    .catch(err => console.error("❌ MongoDB connection error:", err.message));
}

async function disconnectDB() {
  await mongoose.disconnect();
  console.log("🔌 MongoDB disconnected");
}

module.exports = { disconnectDB };
