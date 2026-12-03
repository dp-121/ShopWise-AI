import mongoose from "mongoose";

let transactionSupport;

export async function supportsMongoTransactions() {
  if (transactionSupport !== undefined) {
    return transactionSupport;
  }

  if (!mongoose.connection.db) {
    throw new Error("MongoDB must be connected before checking transaction support.");
  }

  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  transactionSupport = Boolean(hello.setName || hello.msg === "isdbgrid");
  return transactionSupport;
}

export async function withMongoTransaction(operation) {
  if (!(await supportsMongoTransactions())) {
    return operation(null);
  }

  const session = await mongoose.startSession();

  try {
    let result;
    await session.withTransaction(async () => {
      result = await operation(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
