import mongoose from "mongoose";
import { PRODUCT_STATUSES } from "../constants/businessEnums.js";

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 160,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 4000,
    },
    sku: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
      maxlength: 64,
      match: /^[A-Z0-9_-]+$/,
    },
    priceMinorUnits: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    currency: {
      type: String,
      required: true,
      uppercase: true,
      match: /^[A-Z]{3}$/,
    },
    stockQuantity: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    category: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 80,
    },
    status: {
      type: String,
      enum: PRODUCT_STATUSES,
      default: "ACTIVE",
      required: true,
    },
  },
  { timestamps: true, strict: "throw" },
);

productSchema.index({ status: 1, category: 1 });
productSchema.index({ name: "text", description: "text" });

const Product = mongoose.models.Product || mongoose.model("Product", productSchema);

export default Product;
