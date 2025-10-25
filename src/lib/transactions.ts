import { Transaction } from '@/types';
import { authService } from './auth';
import { db } from './firebase';
import { 
  collection, 
  doc, 
  getDoc, 
  getDocs, 
  setDoc, 
  updateDoc, 
  query, 
  where,
  orderBy 
} from 'firebase/firestore';

class TransactionService {
  private readonly COLLECTION_NAME = 'transactions';

  private async getTransactions(): Promise<Transaction[]> {
    try {
      const transactionsRef = collection(db, this.COLLECTION_NAME);
      const snapshot = await getDocs(transactionsRef);
      return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Transaction));
    } catch (error) {
      console.error('Error getting transactions:', error);
      return [];
    }
  }

  private async saveTransaction(transaction: Transaction): Promise<void> {
    try {
      const transactionRef = doc(db, this.COLLECTION_NAME, transaction.id);
      await setDoc(transactionRef, transaction);
    } catch (error) {
      console.error('Error saving transaction:', error);
      throw error;
    }
  }

  private generateId(): string {
    return Date.now().toString() + Math.random().toString(36).substr(2, 9);
  }

  async createTransaction(sellerEmail: string, amount: number, productDescription: string): Promise<Transaction> {
    const currentUser = authService.getCurrentUser();
    if (!currentUser) {
      throw new Error('User not authenticated');
    }

    if (amount > (currentUser.coinBalance || 0)) {
      throw new Error('Insufficient coin balance');
    }

    const transaction: Transaction = {
      id: this.generateId(),
      buyerId: currentUser.id,
      sellerId: 'seller_' + sellerEmail.replace('@', '_').replace('.', '_'),
      buyerEmail: currentUser.email,
      sellerEmail: sellerEmail,
      amount: amount,
      productDescription: productDescription,
      status: 'pending',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    await this.saveTransaction(transaction);

    // Deduct coins from buyer (held in escrow)
    const newCoinBalance = (currentUser.coinBalance || 0) - amount;
    await authService.updateUserBalance(currentUser.id, newCoinBalance, currentUser.cashBalance || 0);

    return transaction;
  }

  async handleSellerResponse(transactionId: string, action: 'accept' | 'reject' | 'fulfill' | 'cannot_fulfill'): Promise<void> {
    try {
      const transactionRef = doc(db, this.COLLECTION_NAME, transactionId);
      const transactionDoc = await getDoc(transactionRef);
      
      if (!transactionDoc.exists()) {
        throw new Error('Transaction not found');
      }

      const transaction = transactionDoc.data() as Transaction;
      const currentUser = authService.getCurrentUser();
      if (!currentUser) {
        throw new Error('User not authenticated');
      }

      switch (action) {
        case 'accept':
          if (transaction.status !== 'pending') {
            throw new Error('Transaction cannot be accepted in current state');
          }
          transaction.status = 'accepted';
          break;

        case 'reject':
          if (transaction.status !== 'pending') {
            throw new Error('Transaction cannot be rejected in current state');
          }
          transaction.status = 'rejected';
          await this.refundToBuyer(transaction);
          break;

        case 'fulfill':
          if (transaction.status !== 'accepted') {
            throw new Error('Transaction must be accepted first');
          }
          transaction.status = 'fulfilled';
          break;

        case 'cannot_fulfill':
          if (transaction.status !== 'accepted') {
            throw new Error('Transaction must be accepted first');
          }
          transaction.status = 'cancelled';
          await this.refundToBuyer(transaction);
          break;
      }

      transaction.updatedAt = new Date().toISOString();
      await updateDoc(transactionRef, transaction);
    } catch (error) {
      console.error('Error handling seller response:', error);
      throw error;
    }
  }

  async handleBuyerResponse(transactionId: string, action: 'received' | 'not_received'): Promise<void> {
    try {
      const transactionRef = doc(db, this.COLLECTION_NAME, transactionId);
      const transactionDoc = await getDoc(transactionRef);
      
      if (!transactionDoc.exists()) {
        throw new Error('Transaction not found');
      }

      const transaction = transactionDoc.data() as Transaction;
      const currentUser = authService.getCurrentUser();
      if (!currentUser) {
        throw new Error('User not authenticated');
      }

      switch (action) {
        case 'received':
          if (transaction.status !== 'fulfilled') {
            throw new Error('Product must be marked as sent first');
          }
          transaction.status = 'completed';
          break;

        case 'not_received':
          if (transaction.status !== 'fulfilled') {
            throw new Error('Product must be marked as sent first');
          }
          transaction.status = 'disputed';
          break;
      }

      transaction.updatedAt = new Date().toISOString();
      await updateDoc(transactionRef, transaction);
    } catch (error) {
      console.error('Error handling buyer response:', error);
      throw error;
    }
  }

  async handleDisputeResponse(transactionId: string, action: 'product_returned' | 'product_not_returned' | 'confirm_return' | 'deny_return'): Promise<void> {
    try {
      const transactionRef = doc(db, this.COLLECTION_NAME, transactionId);
      const transactionDoc = await getDoc(transactionRef);
      
      if (!transactionDoc.exists()) {
        throw new Error('Transaction not found');
      }

      const transaction = transactionDoc.data() as Transaction;

      if (transaction.status !== 'disputed') {
        throw new Error('Transaction must be in disputed state');
      }

      switch (action) {
        case 'product_returned':
          transaction.status = 'disputed';
          break;

        case 'confirm_return':
          transaction.status = 'refunded';
          await this.refundToBuyer(transaction);
          break;

        case 'deny_return':
        case 'product_not_returned':
          transaction.status = 'query_raised';
          break;
      }

      transaction.updatedAt = new Date().toISOString();
      await updateDoc(transactionRef, transaction);
    } catch (error) {
      console.error('Error handling dispute response:', error);
      throw error;
    }
  }

  private async refundToBuyer(transaction: Transaction): Promise<void> {
    const currentUser = authService.getCurrentUser();
    if (currentUser) {
      const newCoinBalance = (currentUser.coinBalance || 0) + transaction.amount;
      await authService.updateUserBalance(currentUser.id, newCoinBalance, currentUser.cashBalance || 0);
    }
  }

  async getUserTransactions(): Promise<Transaction[]> {
    const currentUser = authService.getCurrentUser();
    if (!currentUser) {
      return [];
    }

    try {
      const transactionsRef = collection(db, this.COLLECTION_NAME);
      const snapshot = await getDocs(transactionsRef);
      const transactions = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Transaction));
      
      return transactions.filter(t => 
        t.buyerId === currentUser.id || 
        t.buyerEmail === currentUser.email ||
        t.sellerEmail === currentUser.email
      );
    } catch (error) {
      console.error('Error getting user transactions:', error);
      return [];
    }
  }

  async getTransactionById(id: string): Promise<Transaction | null> {
    try {
      const transactionRef = doc(db, this.COLLECTION_NAME, id);
      const transactionDoc = await getDoc(transactionRef);
      
      if (!transactionDoc.exists()) {
        return null;
      }

      return { id: transactionDoc.id, ...transactionDoc.data() } as Transaction;
    } catch (error) {
      console.error('Error getting transaction by id:', error);
      return null;
    }
  }

  // Legacy method for backward compatibility
  async respondToPayment(transactionId: string, response: 'accept' | 'reject'): Promise<void> {
    return this.handleSellerResponse(transactionId, response);
  }
}

export const transactionService = new TransactionService();