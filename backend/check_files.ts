import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import Product from './src/models/Product';

// Database address comes from backend/.env (never hardcode credentials here)
dotenv.config({ path: path.resolve(__dirname, '.env') });
const MURI = process.env.MONGODB_URI as string;

async function check() {
  try {
    await mongoose.connect(MURI);
    console.log('Connected');

    // Find categories with "file" in name
    const count = await Product.countDocuments({ productName: { $regex: /file/i } });
    console.log(`\nFound ${count} products with "file" in name.`);

    const samples = await Product.find({ productName: { $regex: /file/i } })
      .limit(10)
      .select('productName category subcategory');

    console.log('\nSample Files in DB:');
    samples.forEach(s => {
      console.log(`- ${s.productName} (Cat: ${s.category}, Subcat: ${s.subcategory})`);
    });

    process.exit(0);
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}

check();
