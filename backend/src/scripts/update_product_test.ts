import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';

// Unnati database from backend/.env (never hardcode credentials here)
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
const MONGO_URI = process.env.MONGODB_URI as string;

async function run() {
  await mongoose.connect(MONGO_URI);
  const Product = mongoose.model('Product', new mongoose.Schema({}, { strict: false }));

  const result = await Product.updateOne(
    { productName: 'CAPITAL BULBUL KHUTI RS20' },
    {
      $set: {
        storageLocation: {
          city: 'Delhi',
          warehouse: 'Main Hub',
          room: 'Room A',
          rackNumber: 'Rack-03'
        },
        rackNumber: 'Rack-03'
      }
    }
  );

  console.log('Update result:', result);
  process.exit(0);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
