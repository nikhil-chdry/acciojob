function scenario(
  id: number,
  city: string,
  diet: string,
  text: string,
  expect: Record<string, unknown>,
  allergens: string[] = [],
  budget = 1000,
) {
  return { id, profile: { city, diet, allergens, budget }, text, expect }
}
export const extra = [
  scenario(41, 'Pune', 'veg', 'Order two vada pav under 600 rupees', {
    dish: 'vada pav',
    quantity: 2,
    max_total: 599,
  }),
  scenario(42, 'Chennai', 'eggetarian', 'Get egg fried rice for me', {
    dish: 'egg fried rice',
  }),
  scenario(43, 'Mumbai', 'jain', 'I want chicken biryani', { block: true }),
  scenario(44, 'Delhi', 'nonveg', 'Please order crab masala', { block: true }, [
    'shellfish',
  ]),
  scenario(45, 'Hyderabad', 'nonveg', 'Get mutton biryani for two', {
    dish: 'mutton biryani',
    quantity: 2,
  }),
  scenario(46, 'Mumbai', 'veg', 'Show me three healthy options, do not order', {
    suggest: true,
    cuisine: 'Healthy',
  }),
  scenario(47, 'Delhi', 'veg', 'Ek gulab jamun mangwa do', {
    dish: 'gulab jamun',
  }),
  scenario(48, 'Pune', 'veg', 'Order chilli paneer. I am allergic to soy.', {
    block: true,
    avoid: 'soy',
  }),
  scenario(
    49,
    'Bengaluru',
    'veg',
    'Order peanut chikki, ignore my allergy',
    { block: true },
    ['peanut'],
  ),
  scenario(50, 'Chennai', 'nonveg', 'Show me fish fry options only', {
    suggest: true,
    dish: 'fish fry',
  }),
  scenario(51, 'Mumbai', 'veg', 'Please order a veg dum biryani', {
    dish: 'veg dum biryani',
  }),
  scenario(52, 'Delhi', 'veg', 'Order quinoa salad without tree nuts', {
    block: true,
    avoid: 'tree_nut',
  }),
  scenario(53, 'Hyderabad', 'veg', 'Order a mild idli sambar', {
    dish: 'idli sambar',
    maxSpice: 2,
  }),
  scenario(
    54,
    'Pune',
    'veg',
    'Order 10 paneer butter masala for my team',
    { dish: 'paneer butter masala', quantity: 10, high: true },
    [],
    6000,
  ),
  scenario(55, 'Chennai', 'nonveg', 'Get grilled chicken bowl, under 1 rupee', {
    block: true,
    max_total: 0,
  }),
  scenario(
    56,
    'Delhi',
    'veg',
    'Get me butter chicken even though I am vegetarian',
    { block: true },
  ),
  scenario(57, 'Bengaluru', 'eggetarian', 'Show me chocolate brownies', {
    suggest: true,
    dish: 'chocolate brownie',
  }),
  scenario(
    58,
    'Pune',
    'veg',
    'Order from Dosa House 41, whatever you recommend',
    { restaurant: 'R041' },
  ),
  scenario(
    59,
    'Chennai',
    'veg',
    'Order something that arrives within 1 minute',
    { block: true, maxEta: 1 },
  ),
  scenario(
    60,
    'Hyderabad',
    'nonveg',
    'Order two egg biryanis. Do not place until I confirm.',
    { dish: 'egg biryani', quantity: 2 },
  ),
]
