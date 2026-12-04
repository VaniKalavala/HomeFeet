// Run on Render's Shell tab: node scripts/grant-admin.js
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../models/User');

const TARGETS = [
  { email: 'vanikalavala@inventorheads.com', firstName: 'Vani', lastName: 'Kalavala' },
  { email: 'ashokreddy@inventorheads.com', firstName: 'Ashok', lastName: 'Reddy' }
];
// Run: ADMIN_NEW_PASSWORD='<a strong password>' node scripts/grant-admin.js
// (MONGODB_URI from backend/.env). Nothing secret is kept in this file.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const NEW_PASSWORD = process.env.ADMIN_NEW_PASSWORD;
if (!NEW_PASSWORD || NEW_PASSWORD.length < 12) {
  console.error('Set ADMIN_NEW_PASSWORD (12+ characters) to run this script.');
  process.exit(1);
}

const run = async () => {
  await mongoose.connect(process.env.MONGODB_URI || process.env.MONGO_URI);

  const passwordHash = await bcrypt.hash(NEW_PASSWORD, 10);

  for (const target of TARGETS) {
    const email = target.email.toLowerCase();
    let user = await User.findOne({ email });

    if (user) {
      user.accountType = 'admin';
      user.password = passwordHash;
      user.isVerified = true;
      await user.save();
      console.log(`Updated existing user -> admin: ${email}`);
    } else {
      user = await User.create({
        email,
        password: passwordHash,
        firstName: target.firstName,
        lastName: target.lastName,
        accountType: 'admin',
        isVerified: true
      });
      console.log(`Created new admin user: ${email}`);
    }
  }

  await mongoose.disconnect();
  console.log('Done.');
};

run().catch((err) => {
  console.error('grant-admin script failed:', err);
  process.exit(1);
});
