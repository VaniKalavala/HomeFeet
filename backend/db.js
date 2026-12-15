const mongoose = require('mongoose');

// The connection string (with the password) comes from the environment:
// MONGODB_URI on Render / AWS, or backend/.env locally. Never in the code.
const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
if (!uri) {
  console.error('❌ MONGODB_URI is not set. Add it to the server environment (or backend/.env).');
} else {
  // Keep trying: if the database is briefly unreachable when the server
  // starts (Atlas upgrade / restart), connect as soon as it is back instead
  // of staying disconnected until the next manual restart.
  const connect = (attempt = 1) => mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 })
    .then(() => console.log("✅ MongoDB connected"))
    .catch((err) => {
      const wait = Math.min(60, 5 * attempt);
      console.error(`❌ MongoDB connection error (try ${attempt}, again in ${wait}s):`, err.message);
      setTimeout(() => connect(attempt + 1), wait * 1000);
    });
  connect();
}

async function disconnectDB() {
  await mongoose.disconnect();
  console.log("🔌 MongoDB disconnected");
}

module.exports = { disconnectDB };
