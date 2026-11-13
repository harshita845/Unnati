import assert from "node:assert";

/**
 * Pure simulation of decrementDualInventoryStock logic from variantStockService.ts
 */
function calculateDualInventoryDeduction(
  sealedStock: number,
  openRollBalance: number,
  standardRollSize: number,
  quantityToDeduct: number
) {
  const totalAvailable = sealedStock * standardRollSize + openRollBalance;
  if (totalAvailable < quantityToDeduct) {
    return { success: false, reason: "Insufficient total stock" };
  }

  let newOpenRollBalance: number;
  let newSealedStock: number;
  let rollsOpened = 0;

  if (quantityToDeduct <= openRollBalance) {
    newOpenRollBalance = openRollBalance - quantityToDeduct;
    newSealedStock = sealedStock;
  } else {
    const neededAfterLoose = quantityToDeduct - openRollBalance;
    rollsOpened = Math.ceil(neededAfterLoose / standardRollSize);
    const addedFromRolls = rollsOpened * standardRollSize;
    newOpenRollBalance = addedFromRolls - neededAfterLoose;
    newSealedStock = sealedStock - rollsOpened;
  }

  const newTotalStock = newSealedStock * standardRollSize + newOpenRollBalance;

  return {
    success: true,
    rollsOpened,
    newSealedStock,
    newOpenRollBalance,
    newTotalStock,
  };
}

console.log("\n=======================================================");
console.log("🧪 RUNNING UNIT TESTS FOR DUAL-LEVEL INVENTORY ENGINE");
console.log("=======================================================\n");

// TEST CASE 1: Exact Client Hardware Shop Scenario
// Opening: 5 Rolls (90 ft each) + 34 ft loose
// Customer Order: 50 ft
console.log("▶ Case 1: Client Example (5 Rolls @ 90 ft + 34 ft loose, Order: 50 ft)");
const res1 = calculateDualInventoryDeduction(5, 34, 90, 50);
console.log("  Result:", res1);
assert.strictEqual(res1.success, true);
assert.strictEqual(res1.rollsOpened, 1, "Should open exactly 1 roll");
assert.strictEqual(res1.newSealedStock, 4, "Should have 4 sealed rolls left");
assert.strictEqual(res1.newOpenRollBalance, 74, "Should have 74 ft in open roll");
assert.strictEqual(res1.newTotalStock, 434, "Total stock should be 434 ft (4*90 + 74)");
console.log("  ✅ Case 1 PASSED: 4 Sealed Rolls + 74 Ft loose in open roll (Total 434 Ft)\n");

// TEST CASE 2: Order fits in loose balance (No rolls opened)
// Opening: 4 Rolls (90 ft each) + 74 ft loose
// Customer Order: 20 ft
console.log("▶ Case 2: Order smaller than loose stock (4 Rolls + 74 ft loose, Order: 20 ft)");
const res2 = calculateDualInventoryDeduction(4, 74, 90, 20);
console.log("  Result:", res2);
assert.strictEqual(res2.success, true);
assert.strictEqual(res2.rollsOpened, 0, "No rolls should be opened");
assert.strictEqual(res2.newSealedStock, 4, "Sealed rolls should remain 4");
assert.strictEqual(res2.newOpenRollBalance, 54, "Loose balance should be 54 ft (74 - 20)");
assert.strictEqual(res2.newTotalStock, 414);
console.log("  ✅ Case 2 PASSED: 4 Sealed Rolls + 54 Ft loose (0 rolls opened)\n");

// TEST CASE 3: Multi-roll opening (Customer orders large cut)
// Opening: 4 Rolls (90 ft each) + 10 ft loose
// Customer Order: 150 ft (10 from loose + 140 needed -> requires 2 rolls = 180 ft -> remaining loose: 40 ft)
console.log("▶ Case 3: Large order spanning multiple rolls (4 Rolls + 10 ft loose, Order: 150 ft)");
const res3 = calculateDualInventoryDeduction(4, 10, 90, 150);
console.log("  Result:", res3);
assert.strictEqual(res3.success, true);
assert.strictEqual(res3.rollsOpened, 2, "Should open 2 rolls");
assert.strictEqual(res3.newSealedStock, 2, "Sealed rolls should be 2 (4 - 2)");
assert.strictEqual(res3.newOpenRollBalance, 40, "Loose balance should be 40 ft (180 - 140)");
assert.strictEqual(res3.newTotalStock, 220);
console.log("  ✅ Case 3 PASSED: 2 Sealed Rolls + 40 Ft loose (2 rolls opened)\n");

// TEST CASE 4: Overselling prevention
// Total Available: 1 roll (90 ft) + 10 ft = 100 ft
// Customer Order: 120 ft
console.log("▶ Case 4: Oversell prevention (Total: 100 ft, Order: 120 ft)");
const res4 = calculateDualInventoryDeduction(1, 10, 90, 120);
console.log("  Result:", res4);
assert.strictEqual(res4.success, false);
console.log("  ✅ Case 4 PASSED: Rejected order due to insufficient total stock\n");

console.log("=======================================================");
console.log("🎉 ALL DUAL-INVENTORY UNIT TESTS PASSED (100% ACCURATE)");
console.log("=======================================================\n");

