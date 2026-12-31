import { Test, TestingModule } from '@nestjs/testing';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { AdvertisementsController } from './advertisements.controller';
import { AdvertisementsService } from './advertisements.service';
import { CreateAdDto } from './dto/create-ad.dto';
import { UpdateAdDto } from './dto/update-ad.dto';
import { Advertisement } from './entities/advertisement.entity';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

import { GetAdvertisementsDto } from './dto/get-advertisements.dto';

describe('AdvertisementsController', () => {
  let controller: AdvertisementsController;
  let service: jest.Mocked<AdvertisementsService>;
  let cacheManager: any;

  const mockAdsService = () => ({
    findAll: jest.fn(),
    findOpenBidding: jest.fn(),
    findOne: jest.fn(),
    findBySlug: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  });

  const mockCacheManager = () => ({
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
    clear: jest.fn(),
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdvertisementsController],
      providers: [
        {
          provide: AdvertisementsService,
          useFactory: mockAdsService,
        },
        {
          provide: CACHE_MANAGER,
          useFactory: mockCacheManager,
        },
      ],
    }).compile();

    controller = module.get<AdvertisementsController>(AdvertisementsController);
    service = module.get(AdvertisementsService);
    cacheManager = module.get(CACHE_MANAGER);
  });

  describe('findAll', () => {
    it('should return from cache if it exists', async () => {
      const cachedData = {
        data: [{ id: 1, title: 'Ad 1' }],
        meta: {
          totalItems: 1,
          itemCount: 1,
          itemsPerPage: 10,
          totalPages: 1,
          currentPage: 1,
        },
      };
      cacheManager.get.mockResolvedValue(cachedData);

      const query: GetAdvertisementsDto = { page: 1, limit: 10 };
      const result = await controller.findAll(query);
      expect(result).toEqual(cachedData);
      expect(cacheManager.get).toHaveBeenCalledWith(
        'advertisements_list_p_1_l_10',
      );
      expect(service.findAll).not.toHaveBeenCalled();
    });

    it('should query service and set cache if not cached', async () => {
      const freshData = [
        { id: 1, title: 'Ad 1', price: 100, slug: 'ad-1' },
      ] as Advertisement[];
      cacheManager.get.mockResolvedValue(null);
      service.findAll.mockResolvedValue({ data: freshData, total: 1 });

      const query: GetAdvertisementsDto = { page: 1, limit: 10 };
      const result = await controller.findAll(query);
      expect(result.data).toHaveLength(1);
      expect(result.data[0].title).toBe('Ad 1');
      expect(cacheManager.set).toHaveBeenCalledWith(
        'advertisements_list_p_1_l_10',
        expect.any(Object),
      );
    });

    it('should include the search term in the cache key', async () => {
      cacheManager.get.mockResolvedValue(null);
      service.findAll.mockResolvedValue({ data: [], total: 0 });

      const query: GetAdvertisementsDto = {
        page: 1,
        limit: 10,
        categoryId: 3,
        q: '  iPhone   13 ',
      };
      await controller.findAll(query);
      expect(cacheManager.get).toHaveBeenCalledWith(
        'advertisements_list_cat_3_q_iphone%2013_p_1_l_10',
      );
      expect(service.findAll).toHaveBeenCalledWith(query);
    });

    it('should include biddingEnabled in the cache key when specified', async () => {
      cacheManager.get.mockResolvedValue(null);
      service.findAll.mockResolvedValue({ data: [], total: 0 });

      const query: GetAdvertisementsDto = {
        page: 1,
        limit: 24,
        biddingEnabled: false,
      };
      await controller.findAll(query);
      expect(cacheManager.get).toHaveBeenCalledWith(
        'advertisements_list_bid_false_p_1_l_24',
      );
      expect(service.findAll).toHaveBeenCalledWith(query);
    });
  });

  describe('findOpenBidding', () => {
    it('returns paginated open-bidding ads with live biddingSummary without using list cache', async () => {
      service.findOpenBidding.mockResolvedValue({
        data: [
          {
            id: 42,
            title: 'Auction Camera',
            slug: 'auction-camera-1',
            price: 500,
            isActive: true,
            bidding: {
              adId: 42,
              status: 'OPEN',
              minPrice: '300.00',
              minIncrement: '10.00',
              expiresAt: null,
              decisionEndsAt: null,
              bidCount: 2,
              highestAmount: '350.00',
            },
          } as unknown as Advertisement,
        ],
        total: 1,
      });

      const res = await controller.findOpenBidding({ page: 1, limit: 6 });

      expect(cacheManager.get).not.toHaveBeenCalled();
      expect(cacheManager.set).not.toHaveBeenCalled();
      expect(service.findOpenBidding).toHaveBeenCalledWith({ page: 1, limit: 6 });
      expect(res.meta).toEqual({
        totalItems: 1,
        itemCount: 1,
        itemsPerPage: 6,
        totalPages: 1,
        currentPage: 1,
      });
      expect(res.data[0].biddingEnabled).toBe(true);
      expect(res.data[0].biddingSummary).toMatchObject({
        adId: 42,
        status: 'OPEN',
        highestAmount: '350.00',
        minimumNextBid: '360.00',
      });
    });
  });

  describe('findBySlug', () => {
    it('should return the advertisement for the given slug', async () => {
      service.findBySlug.mockResolvedValue({
        id: 1,
        title: 'Ad 1',
        slug: 'ad-1',
      } as Advertisement);

      const result = await controller.findBySlug('ad-1');
      expect(service.findBySlug).toHaveBeenCalledWith('ad-1');
      expect(result.title).toBe('Ad 1');
    });
  });

  describe('create', () => {
    it('should create an advertisement and evict cache', async () => {
      const dto = {
        title: 'New Ad',
        description: 'desc',
        price: 50,
        categoryId: 1,
      } as CreateAdDto;
      const user = { sub: 1 } as JwtPayload;
      const mockResult = {
        id: 1,
        ...dto,
        userId: 1,
        slug: 'new-ad-123',
      } as Advertisement;

      service.create.mockResolvedValue(mockResult);

      const result = await controller.create(dto, user, []);
      expect(result.id).toBe(1);
      expect(service.create).toHaveBeenCalledWith(dto, 1, []);
      expect(cacheManager.clear).toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('should update an advertisement and evict cache', async () => {
      const dto = { title: 'Updated Ad' } as UpdateAdDto;
      const user = { sub: 1 } as JwtPayload;
      const mockResult = {
        id: 1,
        title: 'Updated Ad',
        userId: 1,
        slug: 'updated-ad-123',
      } as Advertisement;

      service.update.mockResolvedValue(mockResult);

      const result = await controller.update(1, dto, user, []);
      expect(result.title).toBe('Updated Ad');
      expect(service.update).toHaveBeenCalledWith(1, dto, 1, [], false);
      expect(cacheManager.clear).toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('should remove advertisement and evict cache', async () => {
      const user = { sub: 1 } as JwtPayload;
      service.remove.mockResolvedValue(undefined);

      await expect(controller.remove(1, user)).resolves.not.toThrow();
      expect(service.remove).toHaveBeenCalledWith(1, user);
      expect(cacheManager.clear).toHaveBeenCalled();
    });
  });
});
