import { Transfer, User, CoinConversion } from '@/types';
import { authService } from './auth';
import { db } from './firebase';
import { 
  collection, 
  doc, 
  getDocs, 
  setDoc, 
  query, 
  where 
} from 'firebase/firestore';

const TRANSFERS_COLLECTION = 'transfers';
const CONVERSIONS_COLLECTION = 'conversions';

export const transferService = {
  // Get all transfers
  async getTransfers(): Promise<Transfer[]> {
    try {
      const transfersRef = collection(db, TRANSFERS_COLLECTION);
      const snapshot = await getDocs(transfersRef);
      return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Transfer));
    } catch (error) {
      console.error('Error getting transfers:', error);
      return [];
    }
  },

  // Save transfer
  async saveTransfer(transfer: Transfer): Promise<void> {
    try {
      const transferRef = doc(db, TRANSFERS_COLLECTION, transfer.id);
      await setDoc(transferRef, transfer);
    } catch (error) {
      console.error('Error saving transfer:', error);
      throw error;
    }
  },

  // Create money transfer
  async createTransfer(recipientEmail: string, amount: number, currency: 'coins' | 'cash', description: string): Promise<Transfer> {
    const currentUser = authService.getCurrentUser();
    if (!currentUser) {
      throw new Error('User not authenticated');
    }

    // Check if sender has sufficient balance
    const requiredBalance = currency === 'coins' ? currentUser.coinBalance : currentUser.cashBalance;
    if (requiredBalance < amount) {
      throw new Error(`Insufficient ${currency} balance`);
    }

    // Find recipient by email
    const recipient = await authService.getUserByEmail(recipientEmail);
    if (!recipient) {
      throw new Error('Recipient not found with this email');
    }

    if (recipient.id === currentUser.id) {
      throw new Error('Cannot transfer to yourself');
    }

    const newTransfer: Transfer = {
      id: Date.now().toString(),
      fromUserId: currentUser.id,
      toUserId: recipient.id,
      fromUserEmail: currentUser.email,
      toUserEmail: recipient.email,
      amount: amount,
      currency: currency,
      description: description,
      status: 'completed',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    // Process the transfer immediately
    if (currency === 'coins') {
      await authService.updateUserBalance(currentUser.id, currentUser.coinBalance - amount, currentUser.cashBalance);
      await authService.updateUserBalance(recipient.id, recipient.coinBalance + amount, recipient.cashBalance);
    } else {
      await authService.updateUserBalance(currentUser.id, currentUser.coinBalance, currentUser.cashBalance - amount);
      await authService.updateUserBalance(recipient.id, recipient.coinBalance, recipient.cashBalance + amount);
    }

    await this.saveTransfer(newTransfer);

    return newTransfer;
  },

  // Get transfers for a user
  async getUserTransfers(): Promise<Transfer[]> {
    const currentUser = authService.getCurrentUser();
    if (!currentUser) {
      return [];
    }

    try {
      const transfersRef = collection(db, TRANSFERS_COLLECTION);
      const snapshot = await getDocs(transfersRef);
      const transfers = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Transfer));
      
      return transfers.filter(t => t.fromUserId === currentUser.id || t.toUserId === currentUser.id);
    } catch (error) {
      console.error('Error getting user transfers:', error);
      return [];
    }
  }
};

export const conversionService = {
  // Exchange rate: 1 coin = $1 USD
  EXCHANGE_RATE: 1,

  // Get all conversions
  async getConversions(): Promise<CoinConversion[]> {
    try {
      const conversionsRef = collection(db, CONVERSIONS_COLLECTION);
      const snapshot = await getDocs(conversionsRef);
      return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as CoinConversion));
    } catch (error) {
      console.error('Error getting conversions:', error);
      return [];
    }
  },

  // Save conversion
  async saveConversion(conversion: CoinConversion): Promise<void> {
    try {
      const conversionRef = doc(db, CONVERSIONS_COLLECTION, conversion.id);
      await setDoc(conversionRef, conversion);
    } catch (error) {
      console.error('Error saving conversion:', error);
      throw error;
    }
  },

  // Convert coins to cash
  async convertCoinsToMoney(user: User, coinAmount: number): Promise<CoinConversion> {
    if (coinAmount <= 0) {
      throw new Error('Amount must be greater than 0');
    }

    if (user.coinBalance < coinAmount) {
      throw new Error('Insufficient coin balance');
    }

    const cashAmount = coinAmount * this.EXCHANGE_RATE;

    const newConversion: CoinConversion = {
      id: Date.now().toString(),
      userId: user.id,
      type: 'coins_to_cash',
      amount: coinAmount,
      convertedAmount: cashAmount,
      exchangeRate: this.EXCHANGE_RATE,
      status: 'completed',
      createdAt: new Date().toISOString()
    };

    // Process the conversion
    await authService.updateUserBalance(
      user.id, 
      user.coinBalance - coinAmount, 
      user.cashBalance + cashAmount
    );

    await this.saveConversion(newConversion);

    return newConversion;
  },

  // Convert cash to coins
  async convertMoneyToCoins(user: User, cashAmount: number): Promise<CoinConversion> {
    if (cashAmount <= 0) {
      throw new Error('Amount must be greater than 0');
    }

    if (user.cashBalance < cashAmount) {
      throw new Error('Insufficient cash balance');
    }

    const coinAmount = cashAmount / this.EXCHANGE_RATE;

    const newConversion: CoinConversion = {
      id: Date.now().toString(),
      userId: user.id,
      type: 'cash_to_coins',
      amount: cashAmount,
      convertedAmount: coinAmount,
      exchangeRate: this.EXCHANGE_RATE,
      status: 'completed',
      createdAt: new Date().toISOString()
    };

    // Process the conversion
    await authService.updateUserBalance(
      user.id, 
      user.coinBalance + coinAmount, 
      user.cashBalance - cashAmount
    );

    await this.saveConversion(newConversion);

    return newConversion;
  },

  // Get conversions for a user
  async getUserConversions(userId: string): Promise<CoinConversion[]> {
    try {
      const conversionsRef = collection(db, CONVERSIONS_COLLECTION);
      const snapshot = await getDocs(conversionsRef);
      const conversions = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as CoinConversion));
      
      return conversions.filter(c => c.userId === userId);
    } catch (error) {
      console.error('Error getting user conversions:', error);
      return [];
    }
  }
};