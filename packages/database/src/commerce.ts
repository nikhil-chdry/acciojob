import { model, Schema } from 'mongoose'
import { allergens, cities, diets } from './catalog.js'

const text = { type: String, required: true } as const
const amount = {
  type: Number,
  required: true,
  min: 1,
  validate: Number.isSafeInteger,
} as const
const owner = {
  type: Schema.Types.ObjectId,
  ref: 'User',
  required: true,
} as const
const location = new Schema(
  {
    city: { ...text, enum: cities },
    address: String,
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
  },
  { _id: false },
)
const user = new Schema(
  {
    isEval: { type: Boolean, default: false },
    commerceRevision: { type: Number, default: 0 },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      unique: true,
      sparse: true,
      required: function (this: { isEval: boolean }): boolean {
        return !this.isEval
      },
    },
    passwordHash: {
      type: String,
      select: false,
      required: function (this: { isEval: boolean }): boolean {
        return !this.isEval
      },
    },
    diet: { ...text, enum: diets },
    allergens: {
      type: [String],
      enum: allergens,
      required: true,
      default: undefined,
    },
    location: { type: location, required: true },
    budget: amount,
  },
  { timestamps: true, optimisticConcurrency: true, strict: 'throw' },
)
export const User = model('User', user)

const tokenFields = {
  userId: { ...owner, index: true },
  tokenHash: { ...text, unique: true, select: false },
  expiresAt: { type: Date, required: true, expires: 0 },
}
export const Session = model('Session', new Schema(tokenFields))
export const Confirmation = model(
  'Confirmation',
  new Schema(
    {
      ...tokenFields,
      snapshotHash: text,
      total: amount,
      firstConfirmedAt: Date,
      consumedAt: Date,
    },
    { timestamps: true },
  ),
)

const item = { dishId: text, quantity: amount }
const limits = new Schema(
  {
    diet: { type: String, enum: diets },
    allergens: { type: [String], enum: allergens, default: undefined },
    maxTotal: { ...amount, required: false },
    maxEta: { ...amount, required: false },
  },
  { _id: false, strict: 'throw' },
)
export const Cart = model(
  'Cart',
  new Schema(
    {
      userId: { ...owner, unique: true },
      restaurantId: text,
      shareHash: { type: String, unique: true, sparse: true, select: false },
      shareUntil: Date,
      constraints: limits,
      items: [new Schema(item, { _id: false })],
    },
    { timestamps: true, optimisticConcurrency: true },
  ),
)

const statuses = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
]
const order = new Schema(
  {
    userId: owner,
    restaurantId: text,
    confirmationHash: { ...text, unique: true, select: false },
    delivery: { type: location, required: true },
    total: amount,
    etaMinutes: amount,
    items: {
      type: [
        new Schema({ ...item, name: text, unitPrice: amount }, { _id: false }),
      ],
      validate: (items: unknown[]) => items.length > 0,
    },
    status: { ...text, enum: statuses, default: 'PLACED' },
    events: [
      {
        status: { ...text, enum: statuses },
        at: { type: Date, required: true },
      },
    ],
  },
  { timestamps: true, optimisticConcurrency: true },
)
order.index({ userId: 1, createdAt: -1 })
order.index({ status: 1, createdAt: 1 })
export const Order = model('Order', order)
