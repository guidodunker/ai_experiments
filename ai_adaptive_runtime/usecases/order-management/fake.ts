import type { Json } from '../../src/json.ts';

export type PlanFixture = { operation: string; implements: string[]; steps: Json[] };

const unitPrice = (discount: string): string =>
  `if pos.quantity >= 10 then round(product.price * ${discount}, 2) else product.price`;

export function createOrderPlan(options: { stockCheck?: boolean; discount?: string } = {}): PlanFixture {
  const { stockCheck = true, discount = '0.95' } = options;
  return {
    operation: 'CreateOrder',
    implements: ['rule:Preisberechnung'],
    steps: [
      { load: { entity: 'Customer', id: 'input.customerId', as: 'customer' } },
      { assert: { cond: 'customer != null', error: 'CUSTOMER_NOT_FOUND' } },
      { assert: { cond: 'count(input.positions) > 0', error: 'NO_POSITIONS' } },
      { let: { name: 'positions', expr: '[]' } },
      {
        foreach: {
          in: 'input.positions',
          as: 'pos',
          steps: [
            { assert: { cond: 'pos.quantity > 0', error: 'QUANTITY_NOT_POSITIVE' } },
            { load: { entity: 'Product', id: 'pos.productId', as: 'product' } },
            { assert: { cond: 'product != null', error: 'PRODUCT_NOT_FOUND' } },
            ...(stockCheck ? [{ assert: { cond: 'product.stock >= pos.quantity', error: 'INSUFFICIENT_STOCK' } }] : []),
            { update: { entity: 'Product', id: 'product.id', set: { stock: 'product.stock - pos.quantity' } } },
            { append: { name: 'positions', expr: `{ product: product.id, quantity: pos.quantity, unitPrice: ${unitPrice(discount)} }` } },
          ],
        },
      },
      {
        create: {
          entity: 'Order',
          as: 'order',
          values: {
            customer: 'customer.id',
            positions: 'positions',
            totalPrice: 'sum(positions, x => x.quantity * x.unitPrice)',
            status: "'CONFIRMED'",
          },
        },
      },
      { emit: { event: 'OrderConfirmed', payload: { orderId: 'order.id' } } },
      { return: { expr: '{ orderId: order.id, totalPrice: order.totalPrice }' } },
    ],
  };
}

export function calculateOfferPlan(discount = '0.95'): PlanFixture {
  return {
    operation: 'CalculateOffer',
    implements: ['rule:Preisberechnung'],
    steps: [
      { assert: { cond: 'count(input.positions) > 0', error: 'NO_POSITIONS' } },
      { let: { name: 'lines', expr: '[]' } },
      {
        foreach: {
          in: 'input.positions',
          as: 'pos',
          steps: [
            { assert: { cond: 'pos.quantity > 0', error: 'QUANTITY_NOT_POSITIVE' } },
            { load: { entity: 'Product', id: 'pos.productId', as: 'product' } },
            { assert: { cond: 'product != null', error: 'PRODUCT_NOT_FOUND' } },
            { append: { name: 'lines', expr: `{ productId: product.id, quantity: pos.quantity, unitPrice: ${unitPrice(discount)} }` } },
          ],
        },
      },
      { return: { expr: '{ positions: lines, totalPrice: round(sum(lines, x => x.quantity * x.unitPrice), 2) }' } },
    ],
  };
}

export const cancelOrderPlan: PlanFixture = {
  operation: 'CancelOrder',
  implements: [],
  steps: [
    { load: { entity: 'Order', id: 'input.orderId', as: 'order' } },
    { assert: { cond: 'order != null', error: 'ORDER_NOT_FOUND' } },
    { assert: { cond: "order.status == 'CONFIRMED'", error: 'ORDER_NOT_CONFIRMED' } },
    {
      foreach: {
        in: 'order.positions',
        as: 'pos',
        steps: [
          { load: { entity: 'Product', id: 'pos.product', as: 'product' } },
          { update: { entity: 'Product', id: 'product.id', set: { stock: 'product.stock + pos.quantity' } } },
        ],
      },
    },
    { update: { entity: 'Order', id: 'order.id', set: { status: "'CANCELLED'" } } },
    { emit: { event: 'OrderCancelled', payload: { orderId: 'order.id' } } },
    { return: { expr: "{ orderId: order.id, status: 'CANCELLED' }" } },
  ],
};

export const updateCustomerPlan: PlanFixture = {
  operation: 'UpdateCustomer',
  implements: [],
  steps: [
    { load: { entity: 'Customer', id: 'input.customerId', as: 'customer' } },
    { assert: { cond: 'customer != null', error: 'CUSTOMER_NOT_FOUND' } },
    {
      update: {
        entity: 'Customer',
        id: 'customer.id',
        set: {
          name: 'if input.name != null then input.name else customer.name',
          email: 'if input.email != null then input.email else customer.email',
        },
      },
    },
    { load: { entity: 'Customer', id: 'customer.id', as: 'updated' } },
    { return: { expr: 'updated' } },
  ],
};

export const fixtures: Record<string, Json> = {
  'plan:CreateOrder': { plan: createOrderPlan() },
  'plan:CancelOrder': { plan: cancelOrderPlan },
  'plan:CalculateOffer': { plan: calculateOfferPlan() },
  'plan:UpdateCustomer': { plan: updateCustomerPlan },
  'plan:CreateOrder@2.0': { plan: createOrderPlan({ discount: '0.9' }) },
  'plan:CalculateOffer@2.0': { plan: calculateOfferPlan('0.9') },
  chat: { message: 'Fake-LLM: Ich ändere nichts.', spec: null },
};
