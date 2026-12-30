import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Order } from './entities/order.entity';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { AdBidding } from '../bidding/entities/ad-bidding.entity';
import { CreateOrderDto } from './dto/create-order.dto';
import { GetOrdersDto } from './dto/get-orders.dto';
import { OrderStatus } from '../common/enums/order-status.enum';
import { fromCents, toCents } from '../common/utils/money';
import { PaginatedOrderResponseDto } from './dto/order-response.dto';
import { plainToInstance } from 'class-transformer';
import { OrderResponseDto } from './dto/order-response.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../common/enums/notification-type.enum';

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(Advertisement)
    private readonly adRepository: Repository<Advertisement>,
    @InjectRepository(AdBidding)
    private readonly biddingRepository: Repository<AdBidding>,
    private readonly notificationsService: NotificationsService,
  ) { }

  // ── Create ────────────────────────────────────────────────────────────────

  async create(dto: CreateOrderDto, buyerId: number): Promise<OrderResponseDto> {
    // Resolve the ad and derive sellerId
    const ad = await this.adRepository.findOne({
      where: { id: dto.adId },
      relations: { user: true },
    });

    if (!ad) {
      throw new NotFoundException(`Advertisement with ID ${dto.adId} not found.`);
    }
    if (!ad.isActive) {
      throw new BadRequestException('This advertisement is no longer active.');
    }
    if (ad.userId === buyerId) {
      throw new ForbiddenException('You cannot place an order on your own advertisement.');
    }
    // Bid-enabled ads are sold only through accepted bids.
    if (await this.biddingRepository.exists({ where: { adId: ad.id } })) {
      throw new BadRequestException(
        'This advertisement is sold through bidding. Place a bid instead of ordering directly.',
      );
    }
    if (ad.price === null || ad.price === undefined) {
      throw new BadRequestException(
        'This advertisement does not have a direct-order price.',
      );
    }

    const rawPrice = ad.price as number | string;
    const unitPriceStr =
      typeof rawPrice === 'string' ? rawPrice.trim() : rawPrice.toFixed(2);
    const totalPrice = fromCents(toCents(unitPriceStr) * BigInt(dto.quantity));

    const order = this.orderRepository.create({
      adId: dto.adId,
      buyerId,
      sellerId: ad.userId,
      quantity: dto.quantity,
      price: totalPrice,
      address: dto.address,
      message: dto.message ?? null,
      status: OrderStatus.PENDING,
    });

    const saved = await this.orderRepository.save(order);

    // Return with relations for the response DTO
    const full = await this.findOneOrFail(saved.id);

    // Notify the seller that a new order has arrived
    void this.notificationsService.createNotification(
      full.sellerId,
      NotificationType.ORDER_PLACED,
      'New Order Received',
      `${full.buyer.firstName} ${full.buyer.lastName} placed an order for "${full.ad.title}".`,
      full.id,
      full.ad.id,
      full.ad.slug,
    );

    return plainToInstance(OrderResponseDto, full, {
      excludeExtraneousValues: true,
    });
  }

  // ── Find received (seller view) ───────────────────────────────────────────

  async findReceivedOrders(
    sellerId: number,
    dto: GetOrdersDto,
  ): Promise<PaginatedOrderResponseDto> {
    return this.paginate({ sellerId }, dto);
  }

  // ── Find placed (buyer view) ──────────────────────────────────────────────

  async findPlacedOrders(
    buyerId: number,
    dto: GetOrdersDto,
  ): Promise<PaginatedOrderResponseDto> {
    return this.paginate({ buyerId }, dto);
  }

  // ── Ship ──────────────────────────────────────────────────────────────────

  async ship(orderId: number, sellerId: number): Promise<OrderResponseDto> {
    const order = await this.findOneOrFail(orderId);

    if (order.sellerId !== sellerId) {
      throw new ForbiddenException('You do not own this order.');
    }
    if (order.status !== OrderStatus.PENDING) {
      throw new BadRequestException(
        `Only PENDING orders can be shipped. Current status: ${order.status}.`,
      );
    }

    order.status = OrderStatus.SHIPPED;
    await this.orderRepository.save(order);

    const shipped = await this.findOneOrFail(orderId);

    // Notify the buyer that their order is on its way
    void this.notificationsService.createNotification(
      shipped.buyerId,
      NotificationType.ORDER_SHIPPED,
      'Order Shipped',
      `Your order for "${shipped.ad.title}" has been shipped!`,
      shipped.id,
      shipped.ad.id,
      shipped.ad.slug,
    );

    return plainToInstance(OrderResponseDto, shipped, {
      excludeExtraneousValues: true,
    });
  }

  // ── Cancel ────────────────────────────────────────────────────────────────

  async cancel(orderId: number, buyerId: number): Promise<OrderResponseDto> {
    const order = await this.findOneOrFail(orderId);

    if (order.buyerId !== buyerId) {
      throw new ForbiddenException('You did not place this order.');
    }
    if (order.bidId !== null && order.bidId !== undefined) {
      throw new BadRequestException(
        'Orders created from an accepted bid cannot be cancelled.',
      );
    }
    if (order.status !== OrderStatus.PENDING) {
      throw new BadRequestException(
        `Only PENDING orders can be cancelled. Current status: ${order.status}.`,
      );
    }

    order.status = OrderStatus.CANCELLED;
    await this.orderRepository.save(order);

    const cancelled = await this.findOneOrFail(orderId);

    // Notify the seller that the buyer has cancelled
    void this.notificationsService.createNotification(
      cancelled.sellerId,
      NotificationType.ORDER_CANCELLED,
      'Order Cancelled',
      `${cancelled.buyer.firstName} ${cancelled.buyer.lastName} cancelled their order for "${cancelled.ad.title}".`,
      cancelled.id,
      cancelled.ad.id,
      cancelled.ad.slug,
    );

    return plainToInstance(OrderResponseDto, cancelled, {
      excludeExtraneousValues: true,
    });
  }

  // ── Private helpers ───────────────────────────────────────────────────────

  private async findOneOrFail(id: number): Promise<Order> {
    const order = await this.orderRepository.findOne({
      where: { id },
      relations: { ad: true, buyer: true, seller: true },
      // Keep orders readable after a party deletes their (anonymized) account.
      withDeleted: true,
    });
    if (!order) {
      throw new NotFoundException(`Order with ID ${id} not found.`);
    }
    return order;
  }

  private async paginate(
    filter: { sellerId?: number; buyerId?: number },
    dto: GetOrdersDto,
  ): Promise<PaginatedOrderResponseDto> {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 10;
    const skip = (page - 1) * limit;

    const query = this.orderRepository
      .createQueryBuilder('order')
      .leftJoinAndSelect('order.ad', 'ad')
      .leftJoinAndSelect('order.buyer', 'buyer')
      .leftJoinAndSelect('order.seller', 'seller')
      .withDeleted()
      .orderBy('order.createdAt', 'DESC');

    if (filter.sellerId !== undefined) {
      query.where('order.seller_id = :sellerId', { sellerId: filter.sellerId });
    }
    if (filter.buyerId !== undefined) {
      query.where('order.buyer_id = :buyerId', { buyerId: filter.buyerId });
    }
    if (dto.status) {
      query.andWhere('order.status = :status', { status: dto.status });
    }

    query.skip(skip).take(limit);

    const [data, totalItems] = await query.getManyAndCount();

    return {
      data: plainToInstance(OrderResponseDto, data, {
        excludeExtraneousValues: true,
      }),
      meta: {
        totalItems,
        itemCount: data.length,
        itemsPerPage: limit,
        totalPages: Math.ceil(totalItems / limit),
        currentPage: page,
      },
    };
  }
}
