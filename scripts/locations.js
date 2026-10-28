// npm run locations — prints your Square location IDs so you can copy one into .env
import { squareFetch, squareEnv } from '../lib/square.js';

try {
  const { locations = [] } = await squareFetch('GET', '/v2/locations');
  console.log(`\nSquare ${squareEnv()} locations:\n`);
  for (const l of locations) {
    console.log(`  ${l.id}   ${l.name}   (${l.status})`);
  }
  console.log('\nCopy the ACTIVE one into .env as SQUARE_LOCATION_ID=...\n');
} catch (err) {
  console.error('\nCould not reach Square:', err.message);
  console.error('Check SQUARE_ACCESS_TOKEN in your .env file.\n');
  process.exit(1);
}
