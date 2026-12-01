import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotificationsService } from './notifications.service';
import { Notification } from './entities/notification.entity';
import { SseService } from './sse.service';
import { NotificationType } from '../common/enums/notification-type.enum';

describe('NotificationsService.createNotification', () => {
  let service: NotificationsService;
  const repo = { create: jest.fn(), save: jest.fn() };
  const sse = { push: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    repo.create.mockImplementation((v) => v);
    repo.save.mockImplementation(async (v) => ({
      id: 1,
      createdAt: new Date(),
      ...v,
    }));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: getRepositoryToken(Notification), useValue: repo },
        { provide: SseService, useValue: sse },
      ],
    }).compile();
    service = module.get(NotificationsService);
  });

  it('persists adId and adSlug and pushes them over SSE', async () => {
    await service.createNotification(
      5,
      NotificationType.ORDER_PLACED,
      'T',
      'B',
      7,
      12,
      'iphone-15-123',
    );

    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 5,
        orderId: 7,
        adId: 12,
        adSlug: 'iphone-15-123',
      }),
    );
    expect(sse.push).toHaveBeenCalledWith(
      5,
      expect.objectContaining({ adId: 12, adSlug: 'iphone-15-123' }),
    );
  });

  it('defaults orderId, adId and adSlug to null when omitted', async () => {
    await service.createNotification(5, NotificationType.ORDER_SHIPPED, 'T', 'B');

    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: null, adId: null, adSlug: null }),
    );
    expect(sse.push).toHaveBeenCalledWith(
      5,
      expect.objectContaining({ adId: null, adSlug: null }),
    );
  });

  it('never throws when persistence fails', async () => {
    repo.save.mockRejectedValue(new Error('db down'));
    await expect(
      service.createNotification(5, NotificationType.ORDER_PLACED, 'T', 'B'),
    ).resolves.toBeUndefined();
    expect(sse.push).not.toHaveBeenCalled();
  });
});
